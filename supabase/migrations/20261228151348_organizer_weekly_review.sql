alter table organizer_private.entries add column task_completed_at timestamptz;

create function organizer_private.track_task_completion() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not new.done or new.kind <> 'task' then
    new.task_completed_at := null;
  elsif tg_op = 'INSERT' or not old.done then
    new.task_completed_at := now();
  end if;
  return new;
end;
$$;
create trigger track_task_completion before insert or update of done, kind on organizer_private.entries
  for each row execute function organizer_private.track_task_completion();

create table organizer_private.task_postponements (
  owner_id uuid not null,
  task_id uuid not null,
  request_id uuid not null,
  previous_day date not null,
  next_day date,
  reason text check (char_length(reason) <= 2000),
  changed_at timestamptz not null default now(),
  primary key (owner_id, task_id, request_id),
  foreign key (owner_id, task_id) references organizer_private.entries(owner_id, id) on delete cascade,
  check (next_day is null or next_day > previous_day)
);
create index task_postponements_by_week on organizer_private.task_postponements(owner_id, changed_at desc);
alter table organizer_private.task_postponements enable row level security;

create table organizer_private.weekly_priorities (
  owner_id uuid not null references auth.users(id) on delete cascade,
  week date not null check (extract(isodow from week) = 1),
  task_ids uuid[] not null check (cardinality(task_ids) <= 3),
  primary key (owner_id, week)
);
alter table organizer_private.weekly_priorities enable row level security;
revoke all on organizer_private.task_postponements, organizer_private.weekly_priorities
  from public, anon, authenticated, service_role;

create or replace function organizer_private.entry_json(entry organizer_private.entries) returns jsonb
language sql stable set search_path = '' as $$
  select (to_jsonb(entry) - 'owner_id' - 'reminder_revision' - 'task_points' - 'task_reason' - 'task_parent_id' - 'task_relation' - 'task_completed_at') ||
    case when entry.kind = 'task' then jsonb_build_object(
      'task_points', entry.task_points, 'task_reason', entry.task_reason,
      'task_parent_id', entry.task_parent_id, 'task_relation', entry.task_relation,
      'task_completed_at', entry.task_completed_at,
      'postponement_count', (select count(*) from organizer_private.task_postponements p where p.owner_id = entry.owner_id and p.task_id = entry.id),
      'depends_on', coalesce((select jsonb_agg(d.prerequisite_id order by d.prerequisite_id)
        from organizer_private.task_dependencies d where d.owner_id = entry.owner_id and d.task_id = entry.id), '[]'::jsonb)
    ) else '{}'::jsonb end
$$;

alter function organizer_private.save_entry(uuid, jsonb) rename to save_task_workflow;

-- Continue to use the organizer's shared write lock and request receipts.
create function organizer_private.save_entry(owner uuid, item jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  request uuid := (item->>'request_id')::uuid;
  cached organizer_private.receipts;
  previous organizer_private.entries;
  saved organizer_private.entries;
  response jsonb;
  reason text := nullif(btrim(item->>'postponement_reason'), '');
begin
  select * into cached from organizer_private.receipts r where r.owner_id = owner and r.request_id = request;
  if found then
    if cached.input <> item then raise exception 'Identificatorul cererii este deja folosit.'; end if;
    return cached.result;
  end if;
  if item ? 'day' then
    select * into previous from organizer_private.entries e
      where e.owner_id = owner and e.id = (item->>'id')::uuid and e.kind = 'task';
  end if;

  response := organizer_private.save_task_workflow(owner, item);
  if previous.day is not null and not previous.done then
    select * into strict saved from organizer_private.entries e where e.owner_id = owner and e.id = (response->>'id')::uuid;
    if saved.kind = 'task' and not saved.done and (saved.day is null or saved.day > previous.day) then
      if char_length(reason) > 2000 then raise exception 'Use at most 2,000 characters for the postponement reason.'; end if;
      insert into organizer_private.task_postponements(owner_id,task_id,request_id,previous_day,next_day,reason)
        values (owner,saved.id,request,previous.day,saved.day,reason);
      response := organizer_private.entry_json(saved);
      update organizer_private.receipts r set result = response
        where r.owner_id = owner and r.request_id = request;
    end if;
  end if;
  return response;
end;
$$;

create function public.organizer_review(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := organizer_private.google_owner();
  week_start date;
  task uuid;
  targets uuid[];
  history jsonb;
begin
  if owner is null or auth.role() is distinct from 'authenticated' or auth.uid() is distinct from owner then
    raise exception 'Owner access is required.' using errcode = '42501';
  end if;
  if action = 'history' then
    task := (payload->>'task_id')::uuid;
    return coalesce((select jsonb_agg(to_jsonb(p) - 'owner_id' - 'request_id' order by p.changed_at desc, p.request_id)
      from organizer_private.task_postponements p where p.owner_id = owner and p.task_id = task), '[]'::jsonb);
  end if;
  if coalesce(payload->>'week', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Choose a week.'; end if;
  week_start := (payload->>'week')::date;
  if extract(isodow from week_start) <> 1 then raise exception 'Choose the Monday of that week.'; end if;

  if action = 'read' then
    select coalesce(jsonb_agg(jsonb_build_object(
        'task_id', p.task_id, 'title', e.title, 'previous_day', p.previous_day, 'next_day', p.next_day,
        'reason', p.reason, 'changed_at', p.changed_at
      ) order by p.changed_at desc, p.request_id), '[]'::jsonb) into history
      from organizer_private.task_postponements p join organizer_private.entries e on e.id = p.task_id
      where p.owner_id = owner and p.changed_at >= (week_start::timestamp at time zone 'Europe/Bucharest')
        and p.changed_at < ((week_start + 7)::timestamp at time zone 'Europe/Bucharest');
    select w.task_ids into targets from organizer_private.weekly_priorities w where w.owner_id = owner and w.week = week_start + 7;
    return jsonb_build_object('postponed', history, 'priorities', coalesce(targets, '{}'::uuid[]));
  elsif action = 'save_priorities' then
    if jsonb_typeof(payload->'task_ids') is distinct from 'array' then raise exception 'Choose a task list.'; end if;
    if jsonb_array_length(payload->'task_ids') > 3 then raise exception 'Choose up to three priorities.'; end if;
    select coalesce(array_agg(value::uuid order by ordinal), '{}'::uuid[]) into targets
      from jsonb_array_elements_text(payload->'task_ids') with ordinality as item(value, ordinal);
    if cardinality(targets) <> (select count(distinct t) from unnest(targets) t) or exists (
      select 1 from unnest(targets) t where not exists (
        select 1 from organizer_private.entries e where e.id = t and e.kind = 'task' and e.owner_id = owner)
    ) then raise exception 'Choose distinct tasks from this organizer.'; end if;
    insert into organizer_private.weekly_priorities(owner_id,week,task_ids) values (owner,week_start + 7,targets)
      on conflict (owner_id,week) do update set task_ids = excluded.task_ids;
    return to_jsonb(targets);
  end if;
  raise exception 'Unknown review action.';
end;
$$;

revoke all on function organizer_private.save_task_workflow(uuid, jsonb),
  organizer_private.save_entry(uuid, jsonb), public.organizer_review(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer_review(text, jsonb) to authenticated;
