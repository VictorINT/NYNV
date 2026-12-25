create schema organizer_private;
revoke all on schema organizer_private from public, anon, authenticated;

create table organizer_private.settings (
  singleton boolean primary key default true check (singleton),
  owner_email text not null check (owner_email = lower(btrim(owner_email)))
);

create table organizer_private.domains (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  key text,
  unique (owner_id, key),
  unique (owner_id, id)
);
create unique index domains_name on organizer_private.domains(owner_id, lower(name));

create table organizer_private.entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  domain_id uuid,
  kind text not null check (kind in ('task','event','resolution','checkin','watch','inbox')),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  notes text check (char_length(notes) <= 8000),
  original_text text check (char_length(original_text) <= 8000),
  day date,
  starts_at timestamptz,
  source_url text check (char_length(source_url) <= 2000 and source_url ~ '^https://[^[:space:]]+$'),
  tracking_key text check (tracking_key ~ '^[a-z0-9][a-z0-9:_.-]{0,199}$'),
  reminder_minutes integer check (reminder_minutes between 0 and 10080),
  reminder_at timestamptz generated always as
    ((starts_at at time zone 'UTC' - reminder_minutes * interval '1 minute') at time zone 'UTC') stored,
  reminder_revision integer not null default 1,
  done boolean not null default false,
  goal_key text check (goal_key in ('gym','nutrition')),
  value numeric check (value between -1000000 and 1000000),
  created_at timestamptz not null default now(),
  foreign key (owner_id, domain_id) references organizer_private.domains(owner_id, id),
  check (kind not in ('resolution','checkin') or domain_id is not null),
  check (kind <> 'inbox' or char_length(coalesce(btrim(original_text), '')) > 0),
  check ((kind = 'event') = (starts_at is not null)),
  check (kind <> 'checkin' or (day is not null and (value is not null or notes is not null))),
  check (tracking_key is null or (kind = 'event' and source_url is not null)),
  check (reminder_minutes is null or kind = 'event'),
  check (day is null or (kind in ('task','checkin') and extract(year from day) between 1900 and 2200)),
  check (starts_at is null or extract(year from starts_at at time zone 'UTC') between 1900 and 2200),
  check (kind = 'task' or not done),
  unique (owner_id, tracking_key)
);
create unique index starter_resolutions on organizer_private.entries(owner_id, goal_key)
  where kind = 'resolution' and goal_key is not null;
create unique index daily_goals on organizer_private.entries(owner_id, goal_key, day)
  where kind = 'checkin' and goal_key is not null;
create index due_reminders on organizer_private.entries(reminder_at) where reminder_at is not null;

create table organizer_private.receipts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  input jsonb not null,
  result jsonb not null,
  primary key (owner_id, request_id)
);

create function organizer_private.google_owner() returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u
  join auth.identities i on i.user_id = u.id and i.provider = 'google'
  join organizer_private.settings s on s.owner_email = lower(i.identity_data->>'email')
  where lower(u.email) = s.owner_email
    and u.email_confirmed_at is not null
    and i.identity_data->>'email_verified' = 'true'
  order by u.id limit 1
$$;

create function public.organizer_before_user_created(event jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when event#>>'{user,app_metadata,provider}' = 'google'
    and event#>>'{user,user_metadata,email_verified}' = 'true'
    and exists (select 1 from organizer_private.settings
      where owner_email = lower(event#>>'{user,email}'))
  then '{}'::jsonb
  else '{"error":{"http_code":403,"message":"Acest cont Google nu are acces."}}'::jsonb end
$$;
revoke all on function public.organizer_before_user_created(jsonb) from public, anon, authenticated, service_role;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.organizer_before_user_created(jsonb) to supabase_auth_admin;

create function public.organizer_access_token(event jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when (event->>'user_id')::uuid = organizer_private.google_owner()
    then jsonb_build_object('claims', event->'claims')
    else '{"error":{"http_code":403,"message":"Acest cont Google nu are acces."}}'::jsonb end
$$;
revoke all on function public.organizer_access_token(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer_access_token(jsonb) to supabase_auth_admin;

create function organizer_private.entry_json(entry organizer_private.entries) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(entry) - 'owner_id' - 'reminder_revision'
$$;

create function organizer_private.save_entry(owner uuid, item jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  previous organizer_private.entries;
  saved organizer_private.entries;
  candidate organizer_private.entries;
  request uuid := (item->>'request_id')::uuid;
  edit_id uuid := (item->>'id')::uuid;
  tracked text := item->>'tracking_key';
  cached organizer_private.receipts;
  result jsonb;
begin
  if jsonb_typeof(item) <> 'object' or request is null then
    raise exception 'Lipsește identificatorul cererii.';
  end if;
  select * into cached from organizer_private.receipts where owner_id = owner and request_id = request;
  if found then
    if cached.input <> item then raise exception 'Identificatorul cererii este deja folosit.'; end if;
    return cached.result;
  end if;

  if edit_id is not null then
    select * into previous from organizer_private.entries where owner_id = owner and id = edit_id;
    if not found then raise exception 'Intrarea nu există.'; end if;
  elsif tracked is not null then
    select * into previous from organizer_private.entries where owner_id = owner and tracking_key = tracked;
  end if;

  candidate := previous;
  candidate.kind := coalesce(item->>'kind', previous.kind);
  candidate.title := btrim(coalesce(item->>'title', previous.title));
  if item ? 'notes' then candidate.notes := nullif(btrim(item->>'notes'), ''); end if;
  if previous.original_text is null and item ? 'original_text' then
    candidate.original_text := item->>'original_text';
  end if;
  if item ? 'domain_id' then candidate.domain_id := (item->>'domain_id')::uuid; end if;
  if item ? 'day' then candidate.day := (item->>'day')::date; end if;
  if item ? 'value' then candidate.value := (item->>'value')::numeric; end if;
  if item ? 'done' then candidate.done := coalesce((item->>'done')::boolean, false); end if;
  if item ? 'source_url' then candidate.source_url := nullif(btrim(item->>'source_url'), ''); end if;
  if item ? 'starts_at' then
    if item->>'starts_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})$' then
      raise exception 'Ora de start trebuie să includă fusul orar.';
    end if;
    candidate.starts_at := (item->>'starts_at')::timestamptz;
  end if;

  candidate.tracking_key := coalesce(previous.tracking_key, tracked);
  candidate.done := candidate.kind = 'task' and coalesce(candidate.done, false);
  if candidate.kind not in ('task','checkin') then candidate.day := null; end if;
  if candidate.kind <> 'checkin' then candidate.value := null; end if;
  if previous.goal_key is not null and
    (previous.kind <> candidate.kind or previous.domain_id is distinct from candidate.domain_id) then
    raise exception 'Rezoluția sau bifa inițială trebuie să rămână în domeniul ei.';
  end if;

  if candidate.kind = 'event' then
    if previous.kind is distinct from 'event' then candidate.reminder_minutes := 30; end if;
    if item ? 'reminder_minutes' and (tracked is null or previous.id is null) then
      candidate.reminder_minutes := (item->>'reminder_minutes')::integer;
    end if;
  else
    candidate.starts_at := null;
    candidate.reminder_minutes := null;
  end if;

  if previous.id is null then
    insert into organizer_private.entries (
      owner_id, domain_id, kind, title, notes, original_text, day, starts_at, source_url,
      tracking_key, reminder_minutes, done, value
    ) values (
      owner, candidate.domain_id, candidate.kind, candidate.title, candidate.notes, candidate.original_text,
      candidate.day, candidate.starts_at, candidate.source_url, candidate.tracking_key,
      candidate.reminder_minutes, candidate.done, candidate.value
    ) returning * into saved;
  else
    update organizer_private.entries set
      domain_id = candidate.domain_id, kind = candidate.kind, title = candidate.title,
      notes = candidate.notes, original_text = candidate.original_text, day = candidate.day,
      starts_at = candidate.starts_at, source_url = candidate.source_url,
      tracking_key = candidate.tracking_key, reminder_minutes = candidate.reminder_minutes,
      reminder_revision = previous.reminder_revision + case
        when candidate.starts_at is distinct from previous.starts_at
          or candidate.reminder_minutes is distinct from previous.reminder_minutes then 1 else 0 end,
      done = candidate.done, value = candidate.value
    where owner_id = owner and id = previous.id returning * into saved;
  end if;

  result := organizer_private.entry_json(saved);
  insert into organizer_private.receipts values (owner, request, item, result);
  return result;
end
$$;

create function organizer_private.bootstrap(owner uuid) returns void
language plpgsql set search_path = '' as $$
declare
  sport uuid;
begin
  select id into sport from organizer_private.domains where owner_id = owner and key = 'sport';
  if sport is not null then return; end if;
  insert into organizer_private.domains(owner_id, name, key)
    values (owner, 'Sport și sănătate', 'sport') returning id into sport;
  insert into organizer_private.entries(owner_id, domain_id, kind, title, notes, goal_key)
    values (owner, sport, 'resolution', 'Trei antrenamente la sală pe săptămână', null, 'gym'),
           (owner, sport, 'resolution', 'Alimentație', 'Bifează zilele în care ești mulțumit de alimentație.', 'nutrition');
end
$$;

create function public.organizer(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := organizer_private.google_owner();
  search_text text := lower(btrim(coalesce(payload->>'query', '')));
  item jsonb;
  output jsonb := '[]'::jsonb;
  entry_id uuid;
  local_day date := (now() at time zone 'Europe/Bucharest')::date;
  sport uuid;
  metric text := payload->>'goal';
  goal_count integer;
begin
  if owner is null or (auth.role() is distinct from 'service_role' and auth.uid() is distinct from owner) then
    raise exception 'Accesul este rezervat contului Google autorizat.' using errcode = '42501';
  end if;

  -- One account. Serialize writes so bootstrap, receipts and sports updates are atomic.
  if action not in ('snapshot', 'domains', 'search', 'get', 'access') or
    (action in ('snapshot','domains') and not exists (
      select 1 from organizer_private.domains where owner_id = owner and key = 'sport')) then
    perform 1 from organizer_private.settings where singleton for update;
    perform organizer_private.bootstrap(owner);
  end if;

  case action
    when 'access' then return '{}'::jsonb;
    when 'snapshot' then return jsonb_build_object(
      'domains', coalesce((select jsonb_agg(to_jsonb(d) - 'owner_id' order by d.key nulls last, d.name)
        from organizer_private.domains d where d.owner_id = owner), '[]'::jsonb),
      'entries', coalesce((select jsonb_agg(organizer_private.entry_json(e) order by e.created_at desc)
        from organizer_private.entries e where e.owner_id = owner), '[]'::jsonb));
    when 'domains' then return coalesce(
      (select jsonb_agg(to_jsonb(d) - 'owner_id' order by d.key nulls last, d.name)
        from organizer_private.domains d where d.owner_id = owner), '[]'::jsonb);
    when 'domain_add' then
      insert into organizer_private.domains(owner_id, name) values (owner, btrim(payload->>'name'))
      returning id into entry_id;
      return jsonb_build_object('id', entry_id);
    when 'get' then return (select organizer_private.entry_json(e) from organizer_private.entries e
      where e.owner_id = owner and e.id = (payload->>'id')::uuid);
    when 'search' then return coalesce((
      select jsonb_agg(organizer_private.entry_json(e) order by e.created_at desc)
      from (
        select entry.* from organizer_private.entries entry
        where entry.owner_id = owner
          and (nullif(payload->>'kind', '') is null or entry.kind = payload->>'kind')
          and (nullif(payload->>'domain_id', '') is null or entry.domain_id = (payload->>'domain_id')::uuid)
          and strpos(lower(concat_ws(' ', entry.title, entry.notes, entry.original_text)), search_text) > 0
        order by entry.created_at desc limit 25
      ) e), '[]'::jsonb);
    when 'save' then
      if jsonb_typeof(payload->'items') is distinct from 'array' then raise exception 'Trimite o listă de intrări.'; end if;
      if jsonb_array_length(payload->'items') not between 1 and 20 then raise exception 'Trimite între 1 și 20 de intrări.'; end if;
      for item in select value from jsonb_array_elements(payload->'items') loop
        begin
          output := output || jsonb_build_array(jsonb_build_object(
            'entry', organizer_private.save_entry(owner, item)));
        exception
          when data_exception or integrity_constraint_violation or raise_exception then
            output := output || jsonb_build_array(jsonb_build_object('error',
              case when sqlstate = 'P0001' then sqlerrm
              else 'Verifică titlul, domeniul și câmpurile obligatorii pentru acest tip de intrare.' end));
        end;
      end loop;
      return output;
    when 'daily_goal' then
      if metric is null or metric not in ('gym','nutrition') then raise exception 'Rezoluție necunoscută.'; end if;
      select id into sport from organizer_private.domains where owner_id = owner and key = 'sport';
      if metric = 'gym' and jsonb_typeof(payload->'count') = 'number' then
        goal_count := (payload->>'count')::integer;
      elsif metric = 'nutrition' and jsonb_typeof(payload->'checked') = 'boolean' then
        goal_count := case when payload->'checked' = 'true'::jsonb then 1 else 0 end;
      end if;
      if goal_count is null or goal_count not between 0 and 99 then
        raise exception 'Valoarea bifei este obligatorie.';
      end if;
      if goal_count > 0 then
        insert into organizer_private.entries(owner_id, domain_id, kind, title, day, goal_key, value)
          values (owner, sport, 'checkin', case metric when 'gym' then 'Antrenament la sală' else 'Alimentație' end,
            local_day, metric, goal_count)
          on conflict (owner_id, goal_key, day) where kind = 'checkin' and goal_key is not null
          do update set value = excluded.value;
      else
        delete from organizer_private.entries where owner_id = owner and kind = 'checkin' and goal_key = metric and day = local_day;
      end if;
      return '{}'::jsonb;
    else raise exception 'Operațiune necunoscută.';
  end case;
end
$$;
revoke all on function public.organizer(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer(text, jsonb) to authenticated, service_role;

alter table organizer_private.settings enable row level security;
alter table organizer_private.domains enable row level security;
alter table organizer_private.entries enable row level security;
alter table organizer_private.receipts enable row level security;
create policy read_owned_domains on organizer_private.domains for select to authenticated
  using (owner_id = (select auth.uid()) and owner_id = (select organizer_private.google_owner()));
create policy read_owned_entries on organizer_private.entries for select to authenticated
  using (owner_id = (select auth.uid()) and owner_id = (select organizer_private.google_owner()));
