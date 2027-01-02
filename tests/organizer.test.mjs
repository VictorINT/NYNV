import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import worker from '../chatgpt-site/worker/index.js';

const db = new PGlite({ extensions: { pgcrypto } });
const owner = randomUUID();
const other = randomUUID();
let sport;
let tracked;
const iso = (value) => new Date(value).toISOString();

async function role(name, user = '') {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.role', $1, false), set_config('request.jwt.claim.sub', $2, false)", [name, user]);
  await db.exec(`set role ${name}`);
}

async function organizer(action, payload = {}) {
  const { rows } = await db.query('select public.organizer($1,$2) as data', [action, payload]);
  return rows[0].data;
}

before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create role supabase_auth_admin;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create table auth.identities(user_id uuid references auth.users, provider text, identity_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create function auth.jwt() returns jsonb language sql stable as $$
      select jsonb_build_object('session_id', current_setting('request.jwt.claim.session_id', true))
    $$;
    create function auth.role() returns text language sql stable as $$
      select current_setting('request.jwt.claim.role', true)
    $$;
  `);
  for (const migration of ['20261225193900_organizer.sql', '20261225193914_reminders.sql', '20261226162414_organizer_google_health.sql', '20261226165838_organizer_startup_ideas.sql', '20261227210834_organizer_recovery.sql', '20261227211349_organizer_recovery_lock.sql', '20261228140729_organizer_task_workflow.sql', '20261228143610_organizer_journal.sql', '20261228151348_organizer_weekly_review.sql', '20261229214241_organizer_task_urgency.sql', '20261230134002_organizer_invited_accounts.sql', '20261230143320_organizer_shared_rooms.sql', '20261230144055_organizer_room_game.sql', '20270102164912_organizer_focus_sessions.sql']) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), 'utf8'));
  }
  await db.query("insert into auth.users values ($1,'owner@example.test',now()),($2,'other@example.test',now())", [owner, other]);
  await db.query(`insert into auth.identities values
    ($1,'google','{"email":"owner@example.test","email_verified":true}'),
    ($2,'google','{"email":"other@example.test","email_verified":true}')`, [owner, other]);
  await db.exec("insert into organizer_private.settings(owner_email) values ('owner@example.test')");
});

after(() => db.close());

test('only the backend can access the owner’s sealed Google Health connection', async () => {
  const connection = async (account, operation, credential = null, previous = null) => {
    const { rows } = await db.query('select organizer_google_health_connection($1,$2,$3,$4) as credential',
      [account, operation, credential, previous]);
    return rows[0].credential;
  };
  await role('service_role');
  await assert.rejects(connection(other, 'put', 'example'), { code: '42501' });
  assert.equal(await connection(owner, 'put', 'sealed-original'), 'sealed-original');
  assert.equal(await connection(owner, 'put', 'sealed-next', 'stale-original'), null);
  assert.equal(await connection(owner, 'get'), 'sealed-original');
  await role('authenticated', owner);
  await assert.rejects(connection(owner, 'get'), { code: '42501' });
  await assert.rejects(db.exec('select * from organizer_private.google_health_connections'), { code: '42501' });
  await role('anon');
  await assert.rejects(connection(owner, 'get'), { code: '42501' });
  await role('service_role');
  assert.equal(await connection(owner, 'put', 'sealed-next', 'sealed-original'), 'sealed-next');
  await connection(owner, 'delete', null, 'sealed-original');
  assert.equal(await connection(owner, 'get'), 'sealed-next');
  await connection(owner, 'delete', null, 'sealed-next');
  assert.equal(await connection(owner, 'get'), null);
});

test('auth hooks and RPC reject anonymous, alternate, and unverified users', async () => {
  await role('supabase_auth_admin');
  const before = async (email, provider, verified) => (await db.query('select organizer_before_user_created($1) as data', [{
    user: { email, app_metadata: { provider }, user_metadata: { email_verified: verified } },
  }])).rows[0].data;
  assert.deepEqual(await before('owner@example.test', 'google', true), {});
  assert.equal((await before('other@example.test', 'google', true)).error.http_code, 403);
  assert.equal((await before('owner@example.test', 'google', false)).error.http_code, 403);
  assert.equal((await before('owner@example.test', 'email', true)).error.http_code, 403);
  const claims = { sub: owner };
  const token = async (user_id) => (await db.query('select organizer_access_token($1) as data', [{ user_id, claims }])).rows[0].data;
  assert.deepEqual(await token(owner), { claims });
  assert.equal((await token(other)).error.http_code, 403);
  await role('anon');
  for (const action of ['snapshot', 'save']) await assert.rejects(organizer(action), { code: '42501' });
  await role('authenticated', other);
  for (const action of ['snapshot', 'save']) await assert.rejects(organizer(action), { code: '42501' });
  await role('authenticated', owner);
  await assert.rejects(db.exec('select * from organizer_private.entries'), { code: '42501' });
  await assert.rejects(db.exec('select * from organizer_claim_reminders()'), { code: '42501' });
  await db.exec('reset role');
  await db.query("update auth.identities set identity_data = jsonb_set(identity_data,'{email_verified}','false') where user_id=$1", [owner]);
  await role('authenticated', owner);
  await assert.rejects(organizer('snapshot'), { code: '42501' });
  await db.exec('reset role');
  await db.query("update auth.identities set identity_data = jsonb_set(identity_data,'{email_verified}','true') where user_id=$1", [owner]);
});

test('starter goals, mixed capture, invalid inputs, retries, Inbox correction and lookup', async () => {
  await role('authenticated', owner);
  const initial = await organizer('snapshot');
  assert.equal(initial.domains[0].name, 'Sport și sănătate');
  sport = initial.domains[0].id;
  assert.deepEqual(initial.entries.map(({ goal_key }) => goal_key).sort(), ['gym', 'nutrition']);
  const study = (await organizer('domain_add', { name: 'Studiu' })).id;
  const [checkin] = await organizer('save', { items: [
    { request_id: randomUUID(), kind: 'checkin', title: 'Pagini citite', domain_id: study, day: '2027-01-10', value: 20 },
  ] });
  assert.equal(checkin.entry.value, 20);
  await organizer('daily_goal', { goal: 'gym', count: 2 });
  await organizer('daily_goal', { goal: 'gym', count: 2 });
  assert.equal((await organizer('snapshot')).entries.filter((entry) => entry.kind === 'checkin' && entry.goal_key === 'gym').length, 1);
  await organizer('daily_goal', { goal: 'gym', count: 0 });

  await role('service_role');
  const original = '  Vezi ce era cu documentarul de la Ana.\n';
  const items = [
    { request_id: randomUUID(), kind: 'watch', title: 'Documentar despre munți' },
    { request_id: randomUUID(), kind: 'task', title: 'Pregătește geanta', domain_id: sport, day: '2027-01-10' },
    { request_id: randomUUID(), kind: 'inbox', title: 'Documentar menționat de Ana', original_text: original },
    { request_id: randomUUID(), kind: 'event', title: 'Oră ambiguă', starts_at: '2027-10-31T03:30' },
    { request_id: randomUUID(), kind: 'task', title: 'Domeniu inexistent', domain_id: randomUUID() },
  ];
  const batch = await organizer('save', { items });
  assert.ok(batch.slice(0, 3).every((item) => item.entry));
  assert.ok(batch.slice(3).every((item) => item.error));
  assert.deepEqual(await organizer('save', { items }), batch);
  const id = batch[2].entry.id;
  await role('authenticated', owner);
  const [move] = await organizer('save', { items: [{ request_id: randomUUID(), id, kind: 'watch', notes: 'De căutat cu Ana' }] });
  assert.equal(move.entry.id, id);
  assert.equal(move.entry.original_text, original);
  assert.equal((await organizer('snapshot')).entries.find((entry) => entry.id === id).kind, 'watch');
  await role('service_role');
  assert.equal((await organizer('search', { kind: 'watch', query: 'cu ana' }))[0].id, id);
  assert.equal((await organizer('get', { id })).original_text, original);
});

test('rescheduling keeps one calendar entry and invalidates the previous reminder lease', async () => {
  await role('authenticated', owner);
  const endpoint = {
    endpoint: 'https://web.push.apple.com/test',
    keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) },
  };
  await db.query('select organizer_subscription($1,true)', [endpoint]);
  const firstTime = new Date(Date.now() + 15 * 60_000).toISOString();
  const nextTime = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
  const match = {
    kind: 'event', title: 'Meci de probă', tracking_key: 'test:meci-123',
    source_url: 'https://example.test/meci', starts_at: firstTime,
  };
  await role('service_role');
  const [first] = await organizer('save', { items: [{ ...match, request_id: randomUUID() }] });
  tracked = first.entry;
  assert.equal(first.entry.reminder_minutes, 30);
  const claim = async () => (await db.exec('select * from organizer_claim_reminders()'))[0].rows;
  const old = (await claim())[0];
  assert.equal(old.entry_id, first.entry.id);
  assert.equal((await claim()).length, 0);
  const target = async (job) => (await db.query('select organizer_reminder_target($1,$2,$3,$4) as data',
    [job.entry_id, job.subscription_id, job.revision, job.attempt])).rows[0].data;
  assert.equal((await target(old)).endpoint, endpoint.endpoint);

  await role('authenticated', owner);
  await organizer('save', { items: [{ id: tracked.id, request_id: randomUUID(), reminder_minutes: 45 }] });
  await role('service_role');
  const [next] = await organizer('save', { items: [{ ...match, request_id: randomUUID(), starts_at: nextTime }] });
  assert.equal(next.entry.id, tracked.id);
  assert.equal(next.entry.reminder_minutes, 45);
  assert.equal(iso(next.entry.reminder_at), new Date(Date.parse(nextTime) - 45 * 60_000).toISOString());
  assert.equal(await target(old), null);
  assert.equal((await claim()).length, 0);
  const [due] = await organizer('save', { items: [{ ...match, request_id: randomUUID(), starts_at: firstTime }] });
  const current = (await claim())[0];
  assert.equal(current.entry_id, due.entry.id);
  const currentTarget = await target(current);
  assert.equal(iso(currentTarget.starts_at), firstTime);
  await db.query("select organizer_finish_reminder($1,$2,$3,$4,'sent')",
    [current.entry_id, current.subscription_id, current.revision, current.attempt]);
  assert.equal((await claim()).length, 0);
  assert.equal((await organizer('search', { kind: 'event', query: 'meci de probă' })).length, 1);

  await role('authenticated', owner);
  await organizer('save', { items: [{ id: tracked.id, request_id: randomUUID(), reminder_minutes: null }] });
  await role('service_role');
  const [disabled] = await organizer('save', { items: [{ ...match, request_id: randomUUID(), starts_at: nextTime }] });
  assert.equal(disabled.entry.reminder_at, null);
});

test('Site MCP rejects other accounts and returns the persisted event link to the owner', async (context) => {
  await role('service_role');
  const env = {
    OWNER_CHAT_EMAIL: 'account@example.test', ORGANIZER_BACKEND_URL: 'https://backend.example.test',
    ORGANIZER_APP_URL: 'https://pages.example.test/NYNV/', ORGANIZER_CHAT_TOKEN: 'test-only',
  };
  const post = async (email, method, params) => {
    const headers = email ? { 'oai-authenticated-user-id': 'site-user', 'oai-authenticated-user-email': email } : {};
    return (await worker.fetch(new Request('https://site.example.test/mcp', {
      method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }), env)).json();
  };
  const names = (await post(null, 'tools/list')).result.tools.map(({ name }) => name);
  assert.ok(names.includes('salveaza_idee_startup'));
  assert.ok(names.includes('modifica_intrare'));
  assert.ok(names.includes('planifica_activitate'));
  assert.equal((await post('other@example.test', 'tools/call', { name: 'lista_domenii' })).result.isError, true);
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url.href, env.ORGANIZER_BACKEND_URL + '/functions/v1/chat');
    assert.equal(init.headers.Authorization, 'Bearer ' + env.ORGANIZER_CHAT_TOKEN);
    const { action, payload } = JSON.parse(init.body);
    if (action.startsWith('startup_')) {
      const result = await db.query('select organizer_startups($1,$2) as data', [action.slice(8), payload]);
      return Response.json(result.rows[0]);
    }
    if (action === 'focus_create_activity') {
      const result = await db.query("select organizer_focus('create_activity',$1) as data", [payload]);
      return Response.json(result.rows[0]);
    }
    return Response.json({ data: await organizer(action, payload) });
  });
  const match = {
    request_id: randomUUID(), tracking_key: 'test:meci-123', title: 'Meci de probă',
    starts_at: '2027-01-10T20:00:00+02:00', source_url: 'https://example.test/sursa',
  };
  const result = await post(env.OWNER_CHAT_EMAIL, 'tools/call', { name: 'actualizeaza_meci', arguments: match });
  assert.equal(result.result.isError, false);
  assert.equal(JSON.parse(result.result.content[0].text)[0].entry.url, env.ORGANIZER_APP_URL + '#intrare/' + tracked.id);
  const idea = { request_id: randomUUID(), title: 'From chat', summary: 'Pitch from a conversation.',
    documents: [{ title: 'Brief', body: 'Full brief from chat.' }] };
  const call = async (name, args) => {
    const { result } = await post(env.OWNER_CHAT_EMAIL, 'tools/call', { name, arguments: args });
    assert.equal(result.isError, false);
    return JSON.parse(result.content[0].text);
  };
  const [first, second] = await call('salveaza_intrari', { items: [
    { request_id: randomUUID(), kind: 'task', title: 'MCP prerequisite', task_points: 3, task_urgent: true },
    { request_id: randomUUID(), kind: 'task', title: 'MCP task to edit', day: '2027-01-05', notes: 'Keep these notes' },
  ] });
  assert.equal(first.entry.task_urgent, true);
  assert.equal(first.entry.task_points, 3);
  assert.equal(first.entry.day, null);
  const changes = {
    request_id: randomUUID(), id: second.entry.id, task_points: 8, task_urgent: true,
    task_reason: 'Blocked by preparation', day: null, depends_on: [first.entry.id], postponement_reason: 'Flexible timing',
  };
  const [edited] = await call('modifica_intrare', changes);
  assert.equal(edited.entry.url, second.entry.url);
  assert.equal(edited.entry.day, null);
  assert.equal(edited.entry.task_points, 8);
  assert.equal(edited.entry.task_urgent, true);
  assert.equal(edited.entry.task_reason, 'Blocked by preparation');
  assert.equal(edited.entry.notes, 'Keep these notes');
  assert.equal(edited.entry.postponement_count, 1);
  assert.deepEqual(edited.entry.depends_on, [first.entry.id]);
  assert.deepEqual(await call('modifica_intrare', changes), [edited]);
  const invalidEdit = (args, email = env.OWNER_CHAT_EMAIL) =>
    post(email, 'tools/call', { name: 'modifica_intrare', arguments: args });
  assert.equal((await invalidEdit(changes, 'other@example.test')).result.isError, true);
  assert.equal((await invalidEdit({ request_id: randomUUID(), title: 'Must not create a task' })).result.isError, true);
  const blocked = await invalidEdit({ request_id: randomUUID(), id: edited.entry.id, done: true });
  assert.match(blocked.result.content[0].text, /prerequisites/);
  await call('modifica_intrare', { request_id: randomUUID(), id: first.entry.id, done: true });
  const [next] = await call('salveaza_intrari', { items: [{
    request_id: randomUUID(), kind: 'task', title: 'MCP next step', day: null,
    task_parent_id: edited.entry.id, task_relation: 'next', complete_parent: true,
  }] });
  assert.deepEqual(next.entry.depends_on, [edited.entry.id]);
  assert.equal((await call('deschide_intrare', { id: edited.entry.id })).done, true);
  const { domains } = await call('lista_domenii');
  const resolutionInput = {
    request_id: randomUUID(), kind: 'resolution', title: 'Run my first 10K',
    domain_id: domains.find((domain) => domain.key === 'sport').id, notes: 'Build up to two runs a week.',
  };
  const [resolution] = await call('salveaza_intrari', { items: [resolutionInput] });
  assert.equal(resolution.entry.kind, 'resolution');
  assert.equal(resolution.entry.domain_id, resolutionInput.domain_id);
  assert.deepEqual(await call('salveaza_intrari', { items: [resolutionInput] }), [resolution]);
  const [foundResolution] = await call('cauta_intrari', { kind: 'resolution', query: '10K' });
  assert.equal(foundResolution.url, resolution.entry.url);
  const [updatedResolution] = await call('modifica_intrare', {
    id: resolution.entry.id, request_id: randomUUID(), notes: 'Pick a race in autumn.',
  });
  assert.equal(updatedResolution.entry.notes, 'Pick a race in autumn.');
  assert.equal(updatedResolution.entry.kind, 'resolution');
  const focusRequest = { request_id: randomUUID(), title: 'Learn the basics of SQL', steps: [
    { label: 'Run the first SELECT query', minutes: 15 }, { label: 'Add a WHERE clause', minutes: 20 },
  ] };
  const focusActivity = await call('planifica_activitate', focusRequest);
  assert.equal(focusActivity.id, focusRequest.request_id);
  assert.equal(focusActivity.url, env.ORGANIZER_APP_URL + '#focus');
  assert.deepEqual(await call('planifica_activitate', focusRequest), focusActivity);
  const saved = await call('salveaza_idee_startup', idea);
  assert.equal(saved.url, env.ORGANIZER_APP_URL + '#startups/' + idea.request_id);
  assert.equal((await call('lista_idei_startup'))[0].id, saved.id);
  assert.deepEqual((await call('deschide_idee_startup', { id: saved.id })).documents, idea.documents);
});

test('startup documents are private, validated, and saved with idempotent links', async () => {
  const startups = async (action, payload = {}) =>
    (await db.query('select organizer_startups($1,$2) as data', [action, payload])).rows[0].data;
  const args = { request_id: randomUUID(), title: 'Demo idea', summary: 'A short pitch.', documents: [
    { title: 'Brief', body: 'Problem\n\nProposed solution.' },
    { title: 'Research', url: 'https://example.test/research' },
  ] };
  await role('anon');
  await assert.rejects(startups('list'), { code: '42501' });
  await role('authenticated', other);
  await assert.rejects(startups('get', { id: args.request_id }), { code: '42501' });
  await role('service_role');
  await assert.rejects(startups('save', { ...args, documents: [{ title: 'Broken', url: 'javascript:alert(1)' }] }),
    /Each document/);
  const saved = await startups('save', args);
  assert.deepEqual(await startups('save', args), saved);
  await assert.rejects(startups('save', { ...args, title: 'Different idea' }), /different content/);
  await role('authenticated', owner);
  await assert.rejects(db.exec('select * from organizer_private.startup_ideas'), { code: '42501' });
  const record = (await startups('list')).find((record) => record.id === saved.id);
  assert.equal(record.id, saved.id);
  assert.equal(record.document_count, 2);
  assert.equal('documents' in record, false);
  assert.deepEqual((await startups('get', { id: saved.id })).documents, args.documents);
  assert.equal(await startups('get', { id: 'invalid' }), null);
});


test('Recovery check-ins are private, editable and separate from organizer entries', async () => {
  let token;
  const recover = async (action, payload = {}) =>
    (await db.query('select organizer_recovery($1,$2) as data', [action, { token, ...payload }])).rows[0].data;
  await db.exec('reset role');
  const { rows: [{ day, future, prior, outside }] } = await db.query(`
    select today::text as day, (today+1)::text as future, (today-1)::text as prior, (today-7)::text as outside
    from (select (now() at time zone 'Europe/Bucharest')::date as today) d`);
  await role('anon');
  await assert.rejects(recover('list', { day }), { code: '42501' });
  await role('service_role');
  await assert.rejects(recover('list', { day }), { code: '42501' });
  await role('authenticated', other);
  await assert.rejects(recover('list', { day }), { code: '42501' });
  await role('authenticated', owner);
  await assert.rejects(db.exec('select * from organizer_private.recovery_habits'), { code: '42501' });
  await assert.rejects(db.exec('select * from organizer_private.recovery_checkins'), { code: '42501' });
  await db.exec("select set_config('request.jwt.claim.session_id', 'session-one', false)");
  assert.deepEqual(await recover('status'), { configured: false });
  await assert.rejects(recover('list', { day }), { code: '42501' });
  assert.equal((await recover('setup', { password: 'short' })).status, 'weak');
  const password = 'Fixture-password-123';
  const unlock = await recover('setup', { password });
  assert.equal(unlock.status, 'unlocked');
  token = unlock.token;
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.deepEqual(await recover('status'), { configured: true });
  assert.deepEqual(await recover('list', { day }), []);
  const id = randomUUID();
  const added = { id, name: 'Fictitious habit'};
  assert.deepEqual(await recover('add', added), { ...added, days: {} });
  assert.deepEqual(await recover('add', added), { ...added, days: {} });
  await assert.rejects(recover('add', { ...added, id: randomUUID(), name: 'fictitious habit' }), { code: '23505' });
  await assert.rejects(recover('checkin', { id, day: future, gave_in: true }), /earlier date/);
  await assert.rejects(recover('checkin', { id, day, gave_in: 'true' }), /response/);
  await recover('checkin', { id, day, gave_in: false });
  await recover('checkin', { id, day: prior, gave_in: true });
  await recover('checkin', { id, day: outside, gave_in: true });
  assert.deepEqual(await recover('list', { day }), [{ ...added, days: { [day]: false, [prior]: true } }]);
  assert.deepEqual(await recover('list', { day: outside }), [{ ...added, days: { [outside]: true } }]);
  await recover('checkin', { id, day, gave_in: true });
  await recover('checkin', { id, day: prior, gave_in: null });
  assert.deepEqual(await recover('list', { day }), [{ ...added, days: { [day]: true } }]);
  assert.equal((await organizer('search', { query: added.name })).length, 0);
  await db.exec("select set_config('request.jwt.claim.session_id', 'session-two', false)");
  await assert.rejects(recover('list', { day }), { code: '42501' });
  await db.exec("select set_config('request.jwt.claim.session_id', 'session-one', false)");
  assert.equal(await recover('lock'), true);
  await assert.rejects(recover('list', { day }), { code: '42501' });
  assert.equal((await recover('setup', { password: 'another password' })).status, 'configured');
  for (let attempt = 1; attempt <= 5; attempt++) {
    assert.equal((await recover('unlock', { password: 'wrong-password' })).status, attempt < 5 ? 'invalid' : 'rate_limited');
  }
  assert.equal((await recover('unlock', { password })).status, 'rate_limited');
  await db.exec('reset role');
  await db.exec("update organizer_private.recovery_locks set retry_after = now() - interval '1 minute'");
  await role('authenticated', owner);
  const reopened = await recover('unlock', { password });
  assert.equal(reopened.status, 'unlocked');
  assert.notEqual(reopened.token, token);
  token = reopened.token;
  assert.equal((await recover('list', { day })).length, 1);
  await db.exec('reset role');
  await db.exec("update organizer_private.recovery_unlocks set expires_at = now() - interval '1 minute'");
  await role('authenticated', owner);
  await assert.rejects(recover('list', { day }), { code: '42501' });
});

test('task chains complete atomically and enforce dependencies through the shared write path', async () => {
  await role('authenticated', owner);
  const write = async (item) => (await organizer('save', { items: [{ request_id: randomUUID(), ...item }] }))[0];
  const get = (id) => organizer('get', { id });
  const a = (await write({ kind: 'task', title: 'Workflow A', task_points: 3 })).entry;
  const b = (await write({ kind: 'task', title: 'Workflow B' })).entry;
  const c = (await write({ kind: 'task', title: 'Workflow C', depends_on: [a.id, b.id], task_reason: 'Awaiting input' })).entry;
  assert.equal(a.task_points, 3);
  assert.equal(c.task_reason, 'Awaiting input');
  assert.deepEqual(new Set(c.depends_on), new Set([a.id, b.id]));
  assert.match((await write({ id: a.id, depends_on: [c.id] })).error, /cycle/);
  assert.match((await write({ id: b.id, kind: 'watch' })).error, /must stay a task/);
  assert.match((await write({ id: c.id, done: true })).error, /prerequisites/);
  const failedNext = await write({ kind: 'task', title: 'Impossible successor',
    task_parent_id: c.id, task_relation: 'next', complete_parent: true });
  assert.match(failedNext.error, /prerequisites/);
  assert.deepEqual(await organizer('search', { query: 'Impossible successor' }), []);
  assert.equal((await get(c.id)).done, false);
  await write({ id: a.id, done: true });
  const sub = (await write({ kind: 'task', title: 'Independent subtask',
    task_parent_id: b.id, task_relation: 'subtask' })).entry;
  assert.equal((await write({ id: sub.id, done: true })).entry.done, true);
  assert.equal((await get(b.id)).done, false);
  await role('service_role');
  assert.match((await write({ id: c.id, done: true })).error, /prerequisites/);
  await role('authenticated', owner);
  await write({ id: b.id, done: true });
  const successor = { request_id: randomUUID(), kind: 'task', title: 'Workflow D',
    task_parent_id: c.id, task_relation: 'next', complete_parent: true };
  const created = (await write(successor)).entry;
  assert.deepEqual((await write(successor)).entry, created);
  assert.equal((await get(c.id)).done, true);
  assert.deepEqual(created.depends_on, [c.id]);
  assert.equal(created.task_parent_id, c.id);
  assert.equal((await organizer('search', { query: 'Workflow D' })).length, 1);
  assert.match((await write({ id: a.id, done: false })).error, /dependent/);
});

test('the journals keep the public and password-protected entries separate', async () => {
  const ordinary = async (action, payload = {}) =>
    (await db.query('select organizer_journal($1,$2) as data', [action, payload])).rows[0].data;
  const protectedJournal = async (action, payload = {}) =>
    (await db.query('select organizer_recovery($1,$2) as data', [action, payload])).rows[0].data;
  await role('anon');
  await assert.rejects(ordinary('list'), { code: '42501' });
  await role('authenticated', other);
  await assert.rejects(ordinary('list'), { code: '42501' });
  await role('service_role');
  await assert.rejects(ordinary('list'), { code: '42501' });
  await role('authenticated', owner);
  await db.exec("select set_config('request.jwt.claim.session_id', 'journal-test', false)");
  await assert.rejects(db.exec('select * from organizer_private.journal_entries'), { code: '42501' });
  await assert.rejects(protectedJournal('journal_list'), { code: '42501' });
  const pub = { id: randomUUID(), day: '2026-12-28', title: 'Public fixture', body: 'A regular journal entry.' };
  const pubSaved = await ordinary('save', pub);
  assert.deepEqual(await ordinary('save', pub), pubSaved);
  const credentials = await protectedJournal('unlock', { password: 'Fixture-password-123' });
  assert.equal(credentials.status, 'unlocked');
  const token = credentials.token;
  const privateEntry = { ...pub, id: randomUUID(), title: 'Private fixture' };
  const secret = await protectedJournal('journal_save', { ...privateEntry, token });
  assert.deepEqual(await ordinary('list', { journal: 'private', token }), [pubSaved]);
  assert.deepEqual(await protectedJournal('journal_list', { journal: 'public', token }), [secret]);
  assert.equal(await ordinary('delete', { id: secret.id, updated_at: secret.updated_at }), true);
  assert.deepEqual(await protectedJournal('journal_list', { token }), [secret]);
  const edited = await protectedJournal('journal_save', { ...secret, body: 'Revised text', token });
  assert.deepEqual(await protectedJournal('journal_save', { ...secret, body: 'Revised text', token }), edited);
  await assert.rejects(protectedJournal('journal_save', { ...secret, body: 'Stale different text', token }), /changed/);
  assert.equal(await protectedJournal('journal_delete', { id: edited.id, updated_at: edited.updated_at, token }), true);
  assert.deepEqual(await protectedJournal('journal_list', { token }), []);
  await protectedJournal('lock', { token });
  await assert.rejects(protectedJournal('journal_list', { token }), { code: '42501' });
});

test('weekly review records deadline changes once and stores ordered owner-only priorities', async () => {
  const review = async (action, payload = {}) =>
    (await db.query('select organizer_review($1,$2) as data', [action, payload])).rows[0].data;
  await role('anon');
  await assert.rejects(review('read'), { code: '42501' });
  await role('authenticated', other);
  await assert.rejects(review('read'), { code: '42501' });
  await role('authenticated', owner);
  const { week } = (await db.query("select date_trunc('week', now() at time zone 'Europe/Bucharest')::date::text as week")).rows[0];
  const write = async (item) => {
    const [result] = await organizer('save', { items: [{ request_id: randomUUID(), ...item }] });
    assert.ok(result.entry, result.error);
    return result.entry;
  };
  const task = await write({ kind: 'task', title: 'Review fixture', day: '2027-01-04', task_points: 3 });
  const undated = await write({ kind: 'task', title: 'Review supporting task' });
  const third = await write({ kind: 'task', title: 'Third priority' });
  assert.equal((await write({ id: task.id, day: '2027-01-03' })).postponement_count, 0);
  const postpone = { id: task.id, day: '2027-01-07', request_id: randomUUID(), postponement_reason: 'Waiting for feedback' };
  const moved = await write(postpone);
  assert.equal(moved.postponement_count, 1);
  assert.deepEqual(await write(postpone), moved);
  assert.equal((await write({ id: task.id, day: null, postponement_reason: 'Date to be confirmed' })).postponement_count, 2);
  assert.equal((await write({ id: undated.id, day: '2027-01-04' })).postponement_count, 0);
  const history = await review('history', { task_id: task.id });
  assert.equal(history.length, 2);
  assert.equal(history[0].next_day, null);
  assert.equal(history[1].previous_day, '2027-01-03');
  assert.equal(history[1].reason, 'Waiting for feedback');
  assert.equal((await review('read', { week })).postponed.filter((event) => event.task_id === task.id).length, 2);
  assert.ok((await write({ id: task.id, done: true })).task_completed_at);
  assert.equal((await write({ id: task.id, done: false })).task_completed_at, null);

  const priorities = [third.id, task.id, undated.id];
  assert.deepEqual(await review('save_priorities', { week, task_ids: priorities }), priorities);
  assert.deepEqual((await review('read', { week })).priorities, priorities);
  await assert.rejects(review('save_priorities', { week, task_ids: [...priorities, randomUUID()] }), /up to three/);
  await assert.rejects(review('save_priorities', { week, task_ids: [task.id, task.id] }), /distinct tasks/);
  await assert.rejects(review('save_priorities', { week, task_ids: [randomUUID()] }), /distinct tasks/);
});

test('task urgency works without a date and respects the shared write path', async () => {
  await role('authenticated', owner);
  const write = async (item) => (await organizer('save', { items: [{ request_id: randomUUID(), ...item }] }))[0];
  const ordinary = await write({ kind: 'task', title: 'Normal urgency' });
  assert.equal(ordinary.entry.task_urgent, false);
  const input = { kind: 'task', title: 'Urgent fixture', task_urgent: true, request_id: randomUUID() };
  const created = await write(input);
  assert.ok(created.entry, created.error);
  const { id } = created.entry;
  assert.equal(created.entry.day, null);
  assert.equal(created.entry.task_urgent, true);
  assert.deepEqual(await write(input), created);
  assert.equal((await write({ id, notes: 'Updated notes' })).entry.task_urgent, true);
  assert.equal((await write({ id, day: '2027-01-03' })).entry.task_urgent, true);
  const moved = await write({ id, day: null, task_urgent: false, postponement_reason: 'Date no longer relevant' });
  assert.equal(moved.entry.task_urgent, false);
  assert.equal(moved.entry.postponement_count, 1);
  assert.match((await write({ id, task_urgent: 'true' })).error, /whether the task is urgent/);
  assert.match((await write({ kind: 'watch', title: 'Invalid urgency', task_urgent: true })).error, /only available for tasks/);
  assert.deepEqual(await organizer('search', { query: 'Invalid urgency' }), []);
  assert.equal((await write({ id, task_urgent: true })).entry.task_urgent, true);
  const converted = await write({ id, kind: 'watch' });
  assert.equal(converted.entry.kind, 'watch');
  assert.equal(Object.hasOwn(converted.entry, 'task_urgent'), false);
  assert.equal((await write({ id, kind: 'task' })).entry.task_urgent, false);
});

test('invited accounts get separate data and the existing ChatGPT service stays with its owner', async () => {
  const onboarding = async (complete) =>
    (await db.query('select organizer_onboarding($1) as data', [complete])).rows[0].data;
  const rpc = async (statement, ...params) => (await db.query(statement, params)).rows[0].data;
  const save = async (item) => (await organizer('save', { items: [{ request_id: randomUUID(), ...item }] }))[0];
  const journal = (action, payload = {}) => rpc('select organizer_journal($1,$2) as data', action, payload);
  const review = (action, payload) => rpc('select organizer_review($1,$2) as data', action, payload);
  const health = (account, operation, value = null) =>
    rpc('select organizer_google_health_connection($1,$2,$3) as data', account, operation, value);
  const week = '2027-01-04';

  await role('authenticated', owner);
  const primary = await organizer('snapshot');
  const sharedRequest = randomUUID();
  const ownerTask = (await save({ kind: 'task', title: 'Private owner task', request_id: sharedRequest })).entry;
  const ownerJournal = await journal('list');
  assert.equal(await onboarding(false), false);
  await role('authenticated', other);
  await assert.rejects(onboarding(false), { code: '42501' });
  await db.exec('reset role');
  await db.exec("insert into organizer_private.invitations(email) values ('other@example.test')");
  await role('supabase_auth_admin');
  const hook = { user: { email: 'Other@example.test', app_metadata: { provider: 'google' }, user_metadata: { email_verified: true } } };
  assert.deepEqual(await rpc('select organizer_before_user_created($1) as data', hook), {});
  const claims = { sub: other };
  assert.deepEqual(await rpc('select organizer_access_token($1) as data', { user_id: other, claims }), { claims });
  await role('authenticated', other);
  assert.equal(await onboarding(false), true);
  assert.equal(await onboarding(true), false);
  assert.equal(await onboarding(false), false);
  const invited = await organizer('snapshot', { owner_id: owner });
  assert.equal(invited.domains[0].key, 'sport');
  assert.notEqual(invited.domains[0].id, primary.domains[0].id);
  assert.equal(invited.entries.some((entry) => entry.id === ownerTask.id), false);
  assert.equal(await organizer('get', { id: ownerTask.id }), null);
  assert.deepEqual(await organizer('search', { query: ownerTask.title }), []);
  assert.match((await save({ id: ownerTask.id, title: 'Cross-account edit' })).error, /nu există/);
  assert.ok((await save({ kind: 'task', title: 'Cross-account area', domain_id: primary.domains[0].id })).error);
  assert.match((await save({ kind: 'task', title: 'Cross-account dependency', depends_on: [ownerTask.id] })).error, /could not be found/);
  assert.match((await save({ kind: 'task', title: 'Cross-account parent', task_parent_id: ownerTask.id, task_relation: 'next' })).error, /could not be found/);
  const guestTask = (await save({ kind: 'task', title: 'Private guest task', request_id: sharedRequest })).entry;
  assert.notEqual(guestTask.id, ownerTask.id);
  assert.deepEqual(await journal('list'), []);
  assert.deepEqual(await rpc("select organizer_startups('list') as data"), []);
  assert.deepEqual(await rpc("select organizer_recovery('status') as data"), { configured: false });
  await assert.rejects(review('save_priorities', { week, task_ids: [ownerTask.id] }), /distinct tasks/);
  assert.deepEqual(await review('save_priorities', { week, task_ids: [guestTask.id] }), [guestTask.id]);
  assert.equal((await review('read', { week })).priorities[0], guestTask.id);
  await journal('save', { id: randomUUID(), day: week, title: 'Guest journal entry', body: 'Private to the guest' });
  await assert.rejects(health(other, 'get'), { code: '42501' });
  const guestEndpoint = { endpoint: 'https://web.push.apple.com/guest', keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) } };
  assert.equal(await rpc('select organizer_subscription($1,true) as data', guestEndpoint), true);
  assert.equal(await rpc('select organizer_subscription($1,true) as data', { ...guestEndpoint, endpoint: 'https://web.push.apple.com/test' }), false);
  const guestEvent = (await save({ kind: 'event', title: 'Guest-only event', starts_at: new Date(Date.now() + 15 * 60_000).toISOString() })).entry;

  await role('authenticated', owner);
  assert.equal(await organizer('get', { id: guestTask.id }), null);
  assert.deepEqual(await journal('list'), ownerJournal);
  assert.equal((await review('read', { week })).priorities.includes(guestTask.id), false);
  await role('service_role');
  assert.equal(await organizer('get', { id: guestTask.id, owner_id: other }), null);
  assert.equal((await organizer('get', { id: ownerTask.id, owner_id: other })).id, ownerTask.id);
  assert.deepEqual(await organizer('search', { query: guestTask.title }), []);
  assert.equal(await health(owner, 'put', 'owner-credential'), 'owner-credential');
  assert.equal(await health(other, 'put', 'guest-credential'), 'guest-credential');
  assert.equal(await health(owner, 'get'), 'owner-credential');
  assert.equal(await health(other, 'get'), 'guest-credential');
  const job = (await db.query('select * from organizer_claim_reminders()')).rows.find((item) => item.entry_id === guestEvent.id);
  assert.equal(job.owner_id, other);
  const reminder = await rpc('select organizer_reminder_target($1,$2,$3,$4) as data',
    job.entry_id, job.subscription_id, job.revision, job.attempt);
  assert.equal(reminder.endpoint, guestEndpoint.endpoint);

  await db.exec('reset role');
  await db.exec("delete from organizer_private.invitations where email = 'other@example.test'");
  await role('authenticated', other);
  await assert.rejects(organizer('snapshot'), { code: '42501' });
  await role('service_role');
  await assert.rejects(health(other, 'get'), { code: '42501' });
  assert.equal(await rpc('select organizer_reminder_target($1,$2,$3,$4) as data',
    job.entry_id, job.subscription_id, job.revision, job.attempt), null);
});

test('shared rooms require verified invitations and isolate member check-ins from other accounts', async () => {
  const room = async (action, payload = {}) =>
    (await db.query('select organizer_rooms($1,$2) as data', [action, payload])).rows[0].data;
  await db.exec('reset role');
  const outsider = randomUUID();
  await db.query("insert into auth.users values ($1,'outsider@example.test',now())", [outsider]);
  await db.query(`insert into auth.identities values
    ($1,'google','{"email":"outsider@example.test","email_verified":true}')`, [outsider]);
  await db.exec("insert into organizer_private.invitations(email) values ('other@example.test'), ('outsider@example.test')");
  const room_id = randomUUID();
  const creation = { room_id, title: 'Run together', goal: 'Train for a 10K' };
  const id = { room_id };
  const invitation = { room_id, email: 'Other@example.test' };

  await role('anon');
  await assert.rejects(room('get', id), { code: '42501' });
  await role('service_role');
  await assert.rejects(room('list'), { code: '42501' });
  await role('authenticated', owner);
  await assert.rejects(db.exec('select * from organizer_private.room_updates'), { code: '42501' });
  assert.equal(await room('create', creation), room_id);
  assert.equal(await room('create', creation), room_id);
  assert.equal((await room('list')).rooms.filter((item) => item.id === room_id).length, 1);
  assert.equal((await room('get', id)).members.length, 1);
  assert.equal(await room('invite', invitation), true);
  assert.equal(await room('invite', invitation), true);
  assert.deepEqual((await room('get', id)).pending, ['other@example.test']);
  const privateUpdate = { room_id, request_id: randomUUID(), progress: 10, note: 'First shared training update' };
  await room('post', privateUpdate);
  assert.equal(await room('post', privateUpdate), privateUpdate.request_id);
  await assert.rejects(room('post', { ...privateUpdate, progress: 12 }), /already been used/);
  await assert.rejects(room('post', { room_id, request_id: randomUUID(), progress: 101 }), /whole number/);

  await role('authenticated', outsider);
  assert.deepEqual(await room('list'), { rooms: [], invites: [] });
  await assert.rejects(room('get', id), { code: '42501' });
  await assert.rejects(room('accept', id), { code: '42501' });
  await assert.rejects(room('post', privateUpdate), { code: '42501' });

  await role('authenticated', other);
  assert.deepEqual((await room('list')).invites, [{ id: room_id, title: creation.title }]);
  assert.deepEqual(await room('get', id), { status: 'invited', id: room_id, title: creation.title });
  await assert.rejects(room('post', privateUpdate), { code: '42501' });
  assert.equal(await room('decline', id), true);
  await assert.rejects(room('get', id), { code: '42501' });

  await role('authenticated', owner);
  await room('invite', invitation);
  await room('cancel_invite', invitation);
  assert.deepEqual((await room('get', id)).pending, []);
  await role('authenticated', other);
  await assert.rejects(room('accept', id), { code: '42501' });
  await role('authenticated', owner);
  await room('invite', invitation);

  await role('authenticated', other);
  assert.equal(await room('accept', id), true);
  assert.equal(await room('accept', id), true);
  let snapshot = await room('get', id);
  assert.equal(snapshot.status, 'member');
  assert.equal(snapshot.members.length, 2);
  assert.equal(snapshot.updates[0].note, privateUpdate.note);
  assert.equal(snapshot.members.find((person) => person.is_you).progress, null);
  await assert.rejects(room('invite', { room_id, email: 'outsider@example.test' }), { code: '42501' });
  await room('post', { room_id, request_id: randomUUID(), progress: 20, note: 'First run complete' });
  await role('authenticated', owner);
  snapshot = await room('get', id);
  assert.deepEqual(snapshot.members.map((person) => person.progress), [10, 20]);
  assert.equal(snapshot.updates.find((item) => !item.is_you).note, 'First run complete');
  assert.deepEqual(snapshot.pending, []);
  assert.deepEqual(await organizer('search', { query: 'First run complete' }), []);
  await role('authenticated', other);
  assert.equal(await room('leave', id), true);
  await assert.rejects(room('get', id), { code: '42501' });
  await role('authenticated', owner);
  assert.equal((await room('get', id)).members.length, 1);
  await db.exec('reset role');
  await db.exec("delete from organizer_private.invitations where email in ('other@example.test', 'outsider@example.test')");
});

test('room corners share only selected resolutions and same-day health with the chosen viewer', async () => {
  const room = async (action, payload = {}) =>
    (await db.query('select organizer_rooms($1,$2) as data', [action, payload])).rows[0].data;
  const game = async (action, payload = {}) =>
    (await db.query('select organizer_room_game($1,$2) as data', [action, payload])).rows[0].data;
  const credential = async (operation, value = null, previous = null) =>
    (await db.query('select organizer_google_health_connection($1,$2,$3,$4) as data', [owner, operation, value, previous])).rows[0].data;
  const room_id = randomUUID();
  await db.exec('reset role');
  const { outsider, date } = (await db.query(`select id as outsider,
    (now() at time zone 'Europe/Bucharest')::date::text as date from auth.users where email='outsider@example.test'`)).rows[0];
  await db.exec("insert into organizer_private.invitations(email) values ('other@example.test'), ('outsider@example.test')");
  await role('service_role');
  const before = await credential('get');
  const sealed = 'sealed-corner-fixture';
  await credential('put', sealed);
  await assert.rejects(game('pulse', { room_id, x: 19, y: 30 }), { code: '42501' });

  await role('authenticated', owner);
  await room('create', { room_id, title: 'Corner room', goal: 'Share progress' });
  assert.equal((await game('pulse', { room_id, x: 19, y: 30 }))[0].x, 19);
  for (const email of ['other@example.test', 'outsider@example.test']) await room('invite', { room_id, email });
  const { domains } = await organizer('snapshot');
  const resolutions = (await organizer('save', { items: ['Shared plan', 'Personal plan'].map((title) => ({
    kind: 'resolution', request_id: randomUUID(), title, domain_id: domains[0].id,
  })) })).map(({ entry }) => entry);
  await role('authenticated', other);
  await assert.rejects(game('pulse', { room_id, x: 80, y: 30 }), { code: '42501' });
  await room('accept', { room_id });
  const players = await game('pulse', { room_id, x: 80, y: 30 });
  assert.equal(players.find(({ id }) => id === owner).x, 19);
  assert.deepEqual(await game('corner', { room_id, partner_id: owner }), { resolutions: [], health: null });
  await assert.rejects(game('save_resolutions', { room_id, partner_id: owner, resolution_ids: [resolutions[0].id] }), /your own/);

  await role('authenticated', owner);
  await game('save_resolutions', { room_id, partner_id: other, resolution_ids: [resolutions[0].id] });
  await assert.rejects(game('share_health', { room_id, partner_id: other, date: '2000-01-01', steps: 2000 }), /today.+health/);
  await game('share_health', { room_id, partner_id: other, date, steps: 2000 });
  assert.equal((await game('sharing', { room_id, partner_id: other })).health_shared_today, true);
  await role('authenticated', outsider);
  await room('accept', { room_id });
  assert.deepEqual(await game('corner', { room_id, partner_id: owner }), { resolutions: [], health: null });
  await role('authenticated', other);
  const corner = await game('corner', { room_id, partner_id: owner });
  assert.deepEqual(corner.resolutions, [{ title: 'Shared plan', notes: null }]);
  assert.deepEqual(corner.health, { date, steps: 2000, restingBpm: null, lastNightSleepMinutes: null });
  await db.exec('reset role');
  await db.query("update organizer_private.room_corner_shares set health_day = $1::date - 1 where room_id = $2", [date, room_id]);
  await role('authenticated', other);
  assert.equal((await game('corner', { room_id, partner_id: owner })).health, null);

  await role('authenticated', owner);
  await game('share_health', { room_id, partner_id: other, date, resting_hr: 61 });
  await game('revoke_health', { room_id, partner_id: other });
  assert.equal((await game('sharing', { room_id, partner_id: other })).health_shared_today, false);
  await game('share_health', { room_id, partner_id: other, date, resting_hr: 61 });
  await role('service_role');
  await credential('delete', null, sealed);
  if (before) await credential('put', before);
  await role('authenticated', other);
  assert.equal((await game('corner', { room_id, partner_id: owner })).health, null);
  await room('leave', { room_id });
  await assert.rejects(game('corner', { room_id, partner_id: owner }), { code: '42501' });
  await role('authenticated', owner);
  await room('invite', { room_id, email: 'other@example.test' });
  await role('authenticated', other);
  await room('accept', { room_id });
  assert.deepEqual(await game('corner', { room_id, partner_id: owner }), { resolutions: [], health: null });
});

test('focus sessions split activities into ordered pieces and preserve the other choices on the calendar', async () => {
  const focus = async (action, payload = {}) =>
    (await db.query('select organizer_focus($1,$2) as data', [action, payload])).rows[0].data;
  const { day, tomorrow, last } = (await db.query(`select t::text as day, (t + 1)::text as tomorrow, (t + 2)::text as last
    from (select (now() at time zone 'Europe/Bucharest')::date as t) current_day`)).rows[0];
  const range = { from: day, through: last, include_activities: true };
  const read = () => focus('read', range);
  const podcast = { request_id: randomUUID(), title: 'Consulting podcast', total_minutes: 45, chunk_minutes: 20 };
  const tutorial = { request_id: randomUUID(), title: 'SQL tutorial', steps: [
    { label: 'Set up the database', minutes: 25 }, { label: 'Write a first query', minutes: 20 },
  ] };
  await role('anon');
  await assert.rejects(read(), { code: '42501' });
  await role('authenticated', owner);
  await assert.rejects(db.exec('select * from organizer_private.focus_slots'), { code: '42501' });
  assert.equal(await focus('create_activity', podcast), podcast.request_id);
  assert.equal(await focus('create_activity', podcast), podcast.request_id);
  assert.equal(await focus('create_activity', tutorial), tutorial.request_id);
  await assert.rejects(focus('create_activity', { ...podcast, title: 'Conflicting retry' }), /already been used/);
  const getActivity = (data, id) => data.activities.find((item) => item.id === id);
  const slotPlan = { from: day, through: last, time: '19:30', minutes: 30 };
  assert.equal(await focus('schedule', slotPlan), 3);
  assert.equal(await focus('schedule', slotPlan), 3);
  let report = await read();
  assert.equal(report.slots.length, 3);
  assert.deepEqual(getActivity(report,podcast.request_id).next, { position: 1, minutes: 20, label: null, offset_minutes: 0 });
  assert.equal(getActivity(report,tutorial.request_id).next.label, 'Set up the database');
  const first = { day, activity_id: podcast.request_id, position: 1 };
  await assert.rejects(focus('choose', { ...first, day: tomorrow }), /on the day/);
  await assert.rejects(focus('choose', { ...first, position: 2 }), /no longer available/);
  await assert.rejects(focus('complete', first), /Choose this piece/);
  const alternate = { day, activity_id: tutorial.request_id, position: 1 };
  await focus('choose', alternate);
  await focus('choose', first);
  assert.equal(await focus('schedule', { ...slotPlan, time: '20:00' }), 2);
  assert.equal((await read()).slots[0].time, '19:30');
  assert.equal(await focus('complete', first), true);
  assert.equal(await focus('complete', first), true);
  await assert.rejects(focus('choose', alternate), /already complete/);
  report = await read();
  assert.equal(report.slots[0].completed, true);
  assert.equal(report.slots[0].title, podcast.title);
  assert.equal(report.slots[1].activity_id, null);
  const nextPodcast = getActivity(report,podcast.request_id);
  assert.equal(nextPodcast.done, 1);
  assert.equal(nextPodcast.total, 3);
  assert.equal(nextPodcast.next.offset_minutes, 20);
  assert.equal(getActivity(report,tutorial.request_id).done, 0);
  assert.equal(getActivity(report,tutorial.request_id).next.position, 1);

  await db.exec('reset role');
  const tail = (await db.query('select minutes from organizer_private.focus_pieces where owner_id=$1 and activity_id=$2 and position=3',
    [owner, podcast.request_id])).rows[0];
  assert.equal(tail.minutes, 5);
  await db.exec("insert into organizer_private.invitations(email) values ('other@example.test') on conflict do nothing");
  await role('authenticated', other);
  assert.deepEqual(await read(), { slots: [], activities: [] });
  await focus('schedule', { from: day, through: day, time: '19:00', minutes: 30 });
  await assert.rejects(focus('choose', first), /no longer available/);
  await role('service_role');
  await assert.rejects(read(), { code: '42501' });
});
