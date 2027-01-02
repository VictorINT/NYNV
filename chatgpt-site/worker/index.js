const uuid = { type: 'string', pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' };
const kind = { type: 'string', enum: ['task', 'event', 'resolution', 'checkin', 'watch', 'inbox'] };
const source = { type: 'string', pattern: '^https://[^\\s]+$', maxLength: 2000 };
const dateTime = { type: 'string', format: 'date-time' };
const text = (maxLength) => ({ type: 'string', minLength: 1, maxLength });
const nullable = (schema) => ({ ...schema, type: [schema.type, 'null'] });
const object = (properties = {}, required = []) => ({ type: 'object', additionalProperties: false, properties, required });
const key = { type: 'string', pattern: '^[a-z0-9][a-z0-9:_.-]{0,199}$' };
const requestId = { ...uuid, description: 'UUID nou pentru fiecare modificare. Refolosește-l doar pentru reîncercarea unei cereri identice.' };
const editableFields = {
  kind, title: text(200), domain_id: { ...nullable(uuid), description: 'ID din lista_domenii. Obligatoriu pentru rezoluții și check-in.' }, notes: nullable(text(8000)),
  day: { type: ['string', 'null'], format: 'date', description: 'Data locală Europe/Bucharest. Pentru un task, null elimină termenul.' },
  starts_at: dateTime, source_url: nullable(source), value: { type: ['number', 'null'], minimum: -1000000, maximum: 1000000 },
  reminder_minutes: { type: ['integer', 'null'], minimum: 0, maximum: 10080, description: 'Minute înaintea evenimentului. null dezactivează reminderul.' },
  done: { type: 'boolean', description: 'Doar pentru taskuri. true finalizează, false redeschide.' },
  task_points: { type: ['integer', 'null'], enum: [1, 2, 3, 5, 8, 13, 21, null], description: 'Story points. null elimină estimarea.' },
  task_urgent: { type: 'boolean', description: 'Marcajul Urgent, inclusiv pentru taskuri fără termen. false elimină marcajul.' },
  task_reason: { ...nullable(text(2000)), description: 'Motivul pentru care taskul este încă deschis. null șterge motivul.' },
  depends_on: { type: 'array', maxItems: 100, uniqueItems: true, items: uuid,
    description: 'Lista completă de ID-uri ale taskurilor necesare. Pentru a adăuga sau scoate o dependență, citește mai întâi lista existentă.' },
};
const entry = object({
  request_id: requestId, ...editableFields, original_text: text(8000),
  task_parent_id: { ...uuid, description: 'ID-ul taskului părinte, când creezi un pas următor sau un subtask.' },
  task_relation: { type: 'string', enum: ['next', 'subtask'] },
  complete_parent: { type: 'boolean', description: 'Setează true doar dacă utilizatorul cere să finalizezi și taskul părinte în aceeași operațiune.' },
}, ['request_id', 'kind', 'title']);
const editEntry = object({
  request_id: requestId, id: uuid, ...editableFields,
  postponement_reason: { ...text(2000), description: 'Motivul utilizatorului când mută termenul mai târziu sau îl elimină de pe un task deschis.' },
}, ['request_id', 'id']);
const readOnly = { readOnlyHint: true, openWorldHint: false };
const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const startupDocument = object({
  title: text(200),
  body: { ...text(16000), description: 'Textul complet al documentului, cu titluri de secțiuni și paragrafe separate prin linii goale.' },
  url: { ...source, description: 'Link HTTPS către un document existent, când este disponibil.' },
}, ['title']);

export const tools = [
  {
    name: 'lista_domenii', title: 'Listează domeniile',
    description: 'Află domeniile disponibile înainte de a clasifica intrări. Returnează și data locală în Europe/Bucharest.',
    inputSchema: object(), annotations: readOnly,
  },
  {
    name: 'cauta_intrari', title: 'Caută în organizator',
    description: 'Caută după titlu, notițe sau textul original. Returnează până la 25 de intrări și linkurile lor.',
    inputSchema: object({ query: { type: 'string', maxLength: 200 }, kind, domain_id: uuid }, ['query']),
    annotations: readOnly,
  },
  {
    name: 'deschide_intrare', title: 'Citește o intrare',
    description: 'Citește o intrare după ID, inclusiv sursa, reminderul și linkul ei.',
    inputSchema: object({ id: uuid }, ['id']), annotations: readOnly,
  },
  {
    name: 'salveaza_intrari', title: 'Salvează intrări',
    description: 'Salvează 1–20 de intrări din același mesaj. Pentru o rezoluție de an nou sau un obiectiv pe care utilizatorul vrea să îl vadă în 2027 Overview, folosește kind=resolution, titlul stabilit, notițele relevante și un domain_id din lista_domenii. Dacă domeniul nu este clar, întreabă utilizatorul. Pentru editarea unei rezoluții existente, caută cu kind=resolution și folosește modifica_intrare. Când altă clasificare este ambiguă, folosește inbox și păstrează formularea exactă în original_text. Pentru lucruri de văzut folosește watch. Un checkin cere domeniu, dată și o valoare numerică sau notițe. Un eveniment cere ora cu offset. Confirmă doar intrările salvate și include linkurile. Indică orice eroare de salvare.',
    inputSchema: object({ items: { type: 'array', minItems: 1, maxItems: 20, items: entry } }, ['items']),
    annotations: writes,
  },
  {
    name: 'planifica_activitate', title: 'Împarte o activitate în bucăți',
    description: 'Adaugă o activitate în Focus sessions. Pentru podcasturi și clipuri cu durată cunoscută, trimite total_minutes și chunk_minutes. Pentru un tutorial sau un obiectiv cu etape, trimite steps cu titluri concrete în ordinea parcurgerii și minute estimate. Trimite doar linkul sursă real, când există. Activitatea devine o opțiune pentru sesiunile flexibile din calendar. Confirmă doar după salvare și returnează linkul.',
    inputSchema: object({
      request_id: requestId, title: text(200), source_url: source,
      total_minutes: { type: 'integer', minimum: 1, maximum: 1440 },
      chunk_minutes: { type: 'integer', minimum: 1, maximum: 180 },
      steps: { type: 'array', minItems: 1, maxItems: 120, items: object({
        label: text(200), minutes: { type: 'integer', minimum: 1, maximum: 180 },
      }, ['label', 'minutes']) },
    }, ['request_id', 'title']), annotations: writes,
  },
  {
    name: 'modifica_intrare', title: 'Modifică o intrare existentă',
    description: 'Modifică o intrare după ID. Caută intrarea înainte dacă nu cunoști ID-ul și cere o clarificare dacă rezultatul este ambiguu. Trimite doar câmpurile cerute. Poți schimba titlul, domeniul, notițele sau tipul, seta termenul ori elimina termenul, modifica Story points, urgența, motivul și dependențele, finaliza sau redeschide un task. Pentru amânarea sau eliminarea termenului de pe un task deschis, cere motivul utilizatorului dacă lipsește. Pentru un task nou sau pentru un pas următor, folosește salveaza_intrari. Confirmă modificarea doar după succes și include linkul.',
    inputSchema: editEntry, annotations: writes,
  },
  {
    name: 'salveaza_idee_startup', title: 'Salvează o idee de startup',
    description: 'Salvează o idee discutată cu utilizatorul când acesta acceptă ideea pentru organizator sau cere s-o salvezi. Include un rezumat al ideii și documentele discutate, fiecare cu textul complet, un link HTTPS real sau ambele. Pentru materiale generate în conversație, transmite conținutul complet în body. Nu inventa linkuri. Refolosește request_id numai la reîncercarea exactă a aceleiași salvări. Confirmă doar după succes și transmite linkul.',
    inputSchema: object({
      request_id: uuid, title: text(200), summary: text(2000),
      documents: { type: 'array', maxItems: 10, items: startupDocument },
    }, ['request_id', 'title', 'summary', 'documents']),
    annotations: writes,
  },
  {
    name: 'lista_idei_startup', title: 'Listează ideile de startup',
    description: 'Listează ideile de startup din organizator, cu rezumate, numărul de documente și linkuri.',
    inputSchema: object(), annotations: readOnly,
  },
  {
    name: 'deschide_idee_startup', title: 'Citește o idee de startup',
    description: 'Citește ideea salvată și documentele ei după ID. Folosește lista ideilor ca să găsești ID-ul.',
    inputSchema: object({ id: uuid }, ['id']), annotations: readOnly,
  },
  {
    name: 'actualizeaza_meci', title: 'Înregistrează sau actualizează o programare',
    description: 'Pentru o programare sportivă confirmată, cu sursă verificabilă. Refolosește aceeași cheie tracking_key pentru același meci sau turneu, inclusiv la reprogramare. Cheia se bazează pe un identificator stabil sau pe competiție și participanți, fără dată, oră sau URL de anunț. Folosește un request_id nou când se schimbă datele și același UUID la reîncercarea aceluiași conținut. Confirmă salvarea doar după succes și transmite linkul. Dacă scrierea cere aprobare, spune că salvarea este în așteptare.',
    inputSchema: object({ request_id: uuid, tracking_key: key, title: text(200), starts_at: dateTime, source_url: source },
      ['request_id', 'tracking_key', 'title', 'starts_at', 'source_url']),
    annotations: writes,
  },
];

const protocolVersion = '2026-07-28';
const zone = 'Europe/Bucharest';

function withLink(entry, base, path = 'intrare') {
  const url = new URL(base);
  url.hash = `${path}/${entry.id}`;
  return { ...entry, url: url.href };
}

function toolResponse(data, isError = false) {
  return { content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data) }], isError };
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/' && request.method === 'GET') return new Response('2027 · Organizator personal', {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
    if (path !== '/mcp') return new Response(null, { status: 404 });
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });

    let rpc;
    try {
      const raw = await request.text();
      if (raw.length > 200_000) return new Response(null, { status: 413 });
      rpc = JSON.parse(raw);
    } catch {
      return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 });
    }
    const send = (payload) => Response.json({ jsonrpc: '2.0', id: rpc?.id ?? null, ...payload },
      { headers: { 'Cache-Control': 'no-store' } });
    if (rpc?.jsonrpc !== '2.0') return send({ error: { code: -32600, message: 'Invalid Request' } });
    if (rpc.method === 'server/discover') return send({
      result: { supportedVersions: [protocolVersion], capabilities: { tools: {} } },
    });
    if (rpc.method === 'tools/list') return send({ result: { tools } });
    if (rpc.method !== 'tools/call') return send({ error: { code: -32601, message: 'Method not found' } });

    const user = request.headers.get('oai-authenticated-user-id');
    const email = request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
    if (!user || !email || email !== env.OWNER_CHAT_EMAIL?.trim().toLowerCase()) {
      return send({ result: toolResponse('Acest cont ChatGPT nu are acces la organizator.', true) });
    }
    if (!env.ORGANIZER_BACKEND_URL || !env.ORGANIZER_CHAT_TOKEN || !env.ORGANIZER_APP_URL) {
      return send({ result: toolResponse('Conexiunea cu organizatorul nu este configurată.', true) });
    }

    try {
      return send({ result: await runTool(rpc.params, env) });
    } catch {
      return send({ result: toolResponse('Organizatorul nu a răspuns. Dacă reîncerci aceeași salvare, păstrează identificatorii cererilor.', true) });
    }
  },
};

async function runTool(params, env) {
  const args = params?.arguments ?? {};
  const name = params?.name;
  let action;
  let payload;
  switch (name) {
    case 'lista_domenii': action = 'domains'; break;
    case 'cauta_intrari': action = 'search'; payload = { query: args.query, kind: args.kind, domain_id: args.domain_id }; break;
    case 'deschide_intrare': action = 'get'; payload = { id: args.id }; break;
    case 'salveaza_intrari': {
      if (!Array.isArray(args.items) || args.items.length < 1 || args.items.length > 20) {
        return toolResponse('Trimite între 1 și 20 de intrări.', true);
      }
      action = 'save';
      payload = { items: args.items.map((item) => item && Object.fromEntries(
        Object.entries(item).filter(([field]) => Object.hasOwn(entry.properties, field)),
      )) };
      break;
    }
    case 'modifica_intrare': {
      const validId = new RegExp(uuid.pattern);
      if (typeof args.id !== 'string' || !validId.test(args.id) || typeof args.request_id !== 'string' || !validId.test(args.request_id)) {
        return toolResponse('Alege ID-ul intrării existente și un identificator al cererii.', true);
      }
      const fields = Object.keys(args);
      if (fields.length < 3 || fields.some((field) => !Object.hasOwn(editEntry.properties, field))) {
        return toolResponse('Alege cel puțin un câmp editabil și trimite doar câmpurile acceptate.', true);
      }
      action = 'save';
      payload = { items: [args] };
      break;
    }
    case 'planifica_activitate':
      action = 'focus_create_activity';
      payload = {
        request_id: args.request_id, title: args.title, source_url: args.source_url,
        ...(args.steps === undefined ? { total_minutes: args.total_minutes, chunk_minutes: args.chunk_minutes } : { steps: args.steps }),
      };
      break;
    case 'salveaza_idee_startup':
      action = 'startup_save';
      payload = { request_id: args.request_id, title: args.title, summary: args.summary, documents: args.documents };
      break;
    case 'lista_idei_startup': action = 'startup_list'; break;
    case 'deschide_idee_startup': action = 'startup_get'; payload = { id: args.id }; break;
    case 'actualizeaza_meci':
      action = 'save';
      if (typeof args.tracking_key !== 'string' || !new RegExp(key.pattern).test(args.tracking_key) ||
          typeof args.source_url !== 'string' || !new RegExp(source.pattern).test(args.source_url)) {
        return toolResponse('Programarea necesită o cheie stabilă și un link către sursa confirmării.', true);
      }
      payload = { items: [{
        kind: 'event', request_id: args.request_id, title: args.title,
        tracking_key: args.tracking_key, starts_at: args.starts_at, source_url: args.source_url,
      }] };
      break;
    default: return toolResponse('Instrument necunoscut.', true);
  }
  const endpoint = new URL('/functions/v1/chat', env.ORGANIZER_BACKEND_URL);
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.ORGANIZER_CHAT_TOKEN}` },
    body: JSON.stringify({ action, payload }), redirect: 'error', signal: AbortSignal.timeout(12_000),
  });
  const result = await response.json();
  if (!response.ok) return toolResponse(result.error ?? 'Organizatorul nu a răspuns.', true);
  const base = env.ORGANIZER_APP_URL;
  const data = result.data;
  if (action === 'focus_create_activity') {
    if (typeof data !== 'string') return toolResponse('Activitatea nu a putut fi salvată.', true);
    const url = new URL(base);
    url.hash = 'focus';
    return toolResponse({ id: data, title: args.title, url: url.href });
  }
  if (action === 'startup_list') return toolResponse(data.map((idea) => withLink(idea, base, 'startups')));
  if (action === 'startup_save' || action === 'startup_get') return data
    ? toolResponse(withLink(data, base, 'startups')) : toolResponse('Ideea nu există.', true);
  if (action === 'domains') return toolResponse({
    domains: data, timezone: zone,
    date: new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()),
  });
  if (action === 'get') return data ? toolResponse(withLink(data, base)) : toolResponse('Intrarea nu există.', true);
  if (action === 'search') return toolResponse(data.map((item) => withLink(item, base)));

  const results = data.map((item, index) => item.entry
    ? { index: index + 1, entry: withLink(item.entry, base) }
    : { index: index + 1, error: item.error });
  return toolResponse(results, results.every((item) => !item.entry));
}
