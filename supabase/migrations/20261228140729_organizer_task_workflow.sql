alter table organizer_private.entries add constraint entries_owner_and_id unique (owner_id, id);
alter table organizer_private.entries
  add column task_points integer check (task_points in (1, 2, 3, 5, 8, 13, 21)),
  add column task_reason text check (char_length(task_reason) <= 2000),
  add column task_parent_id uuid,
  add column task_relation text check (task_relation in ('next', 'subtask')),
  add constraint task_parent_owner foreign key (owner_id, task_parent_id) references organizer_private.entries(owner_id, id),
  add constraint task_relation_pair check ((task_parent_id is null) = (task_relation is null));
create index entries_task_parent on organizer_private.entries(owner_id, task_parent_id) where task_parent_id is not null;

create table organizer_private.task_dependencies (
  owner_id uuid not null,
  task_id uuid not null,
  prerequisite_id uuid not null,
  primary key (owner_id, task_id, prerequisite_id),
  foreign key (owner_id, task_id) references organizer_private.entries(owner_id, id) on delete cascade,
  foreign key (owner_id, prerequisite_id) references organizer_private.entries(owner_id, id) on delete cascade,
  check (task_id <> prerequisite_id)
);
create index task_dependencies_prerequisite on organizer_private.task_dependencies(owner_id, prerequisite_id);
alter table organizer_private.task_dependencies enable row level security;
revoke all on organizer_private.task_dependencies from public, anon, authenticated, service_role;

create or replace function organizer_private.entry_json(entry organizer_private.entries) returns jsonb
language sql stable set search_path = '' as $$
  select (to_jsonb(entry) - 'owner_id' - 'reminder_revision' - 'task_points' - 'task_reason' - 'task_parent_id' - 'task_relation') ||
    case when entry.kind = 'task' then jsonb_build_object(
      'task_points', entry.task_points, 'task_reason', entry.task_reason,
      'task_parent_id', entry.task_parent_id, 'task_relation', entry.task_relation,
      'depends_on', coalesce((select jsonb_agg(d.prerequisite_id order by d.prerequisite_id)
        from organizer_private.task_dependencies d where d.owner_id = entry.owner_id and d.task_id = entry.id), '[]'::jsonb)
    ) else '{}'::jsonb end
$$;

alter function organizer_private.save_entry(uuid, jsonb) rename to save_entry_base;

-- The organizer RPC serializes writes before calling this function, including ChatGPT writes.
create function organizer_private.save_entry(owner uuid, item jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  request uuid := (item->>'request_id')::uuid;
  cached organizer_private.receipts;
  result jsonb;
  saved organizer_private.entries;
  parent organizer_private.entries;
  predecessors uuid[];
begin
  select * into cached from organizer_private.receipts r where r.owner_id = owner and r.request_id = request;
  if found then
    if cached.input <> item then raise exception 'Identificatorul cererii este deja folosit.'; end if;
    return cached.result;
  end if;

  result := organizer_private.save_entry_base(owner, item);
  select * into strict saved from organizer_private.entries e where e.owner_id = owner and e.id = (result->>'id')::uuid;

  if saved.kind <> 'task' then
    if item ?| array['task_parent_id', 'task_relation', 'complete_parent', 'depends_on', 'task_points', 'task_reason'] then
      raise exception 'These fields are only available for tasks.';
    end if;
    if saved.task_parent_id is not null
      or exists (select 1 from organizer_private.entries e where e.owner_id = owner and e.task_parent_id = saved.id)
      or exists (select 1 from organizer_private.task_dependencies d
        where d.owner_id = owner and (d.task_id = saved.id or d.prerequisite_id = saved.id)) then
      raise exception 'A linked task must stay a task.';
    end if;
    if saved.task_points is not null or saved.task_reason is not null then
      update organizer_private.entries e set task_points = null, task_reason = null where e.id = saved.id;
    end if;
    return result;
  end if;

  if item ?| array['task_parent_id', 'task_relation', 'complete_parent'] then
    if item->>'id' is not null or coalesce(item->>'task_relation', '') not in ('next', 'subtask') then
      raise exception 'Choose a parent and relation when creating the task.';
    end if;
    select * into parent from organizer_private.entries e
      where e.owner_id = owner and e.id = (item->>'task_parent_id')::uuid and e.kind = 'task' and e.id <> saved.id;
    if not found then raise exception 'The parent task could not be found.'; end if;
    if item->'complete_parent' = 'true'::jsonb and not parent.done then
      perform organizer_private.save_entry(owner, jsonb_build_object(
        'request_id', gen_random_uuid(), 'id', parent.id, 'done', true));
    end if;
    saved.task_parent_id := parent.id;
    saved.task_relation := item->>'task_relation';
  end if;

  if item ? 'task_points' then saved.task_points := (item->>'task_points')::integer; end if;
  if item ? 'task_reason' then saved.task_reason := nullif(btrim(item->>'task_reason'), ''); end if;
  if item ?| array['task_parent_id','task_points','task_reason'] then
    update organizer_private.entries e
      set task_points = saved.task_points, task_reason = saved.task_reason,
        task_parent_id = saved.task_parent_id, task_relation = saved.task_relation
      where e.id = saved.id returning * into saved;
  end if;

  if item ? 'depends_on' or (item ? 'task_parent_id' and saved.task_relation = 'next') then
    if item ? 'depends_on' then
      if jsonb_typeof(item->'depends_on') is distinct from 'array' then
        raise exception 'Choose a list of prerequisite tasks.';
      end if;
      if jsonb_array_length(item->'depends_on') > 100 then raise exception 'Choose at most 100 prerequisites.'; end if;
      select coalesce(array_agg(distinct v::uuid), '{}'::uuid[]) into predecessors
        from jsonb_array_elements_text(item->'depends_on') v;
    else
      select coalesce(array_agg(d.prerequisite_id), '{}'::uuid[]) into predecessors
        from organizer_private.task_dependencies d where d.owner_id = owner and d.task_id = saved.id;
    end if;
    if saved.task_relation = 'next' and not saved.task_parent_id = any(predecessors) then
      predecessors := array_append(predecessors, saved.task_parent_id);
    end if;
    if exists (select 1 from unnest(predecessors) p where not exists (
      select 1 from organizer_private.entries e where e.owner_id = owner and e.id = p and e.kind = 'task'
    )) then raise exception 'One of the prerequisite tasks could not be found.'; end if;
    if exists (
      with recursive ancestors(id) as (
        select unnest(predecessors)
        union
        select d.prerequisite_id from organizer_private.task_dependencies d join ancestors a on a.id = d.task_id
          where d.owner_id = owner
      )
      select 1 from ancestors where id = saved.id
    ) then raise exception 'That dependency would create a cycle.'; end if;
    delete from organizer_private.task_dependencies d where d.owner_id = owner and d.task_id = saved.id;
    insert into organizer_private.task_dependencies (owner_id, task_id, prerequisite_id)
      select owner, saved.id, unnest(predecessors);
  end if;

  if saved.done then
    if exists (select 1 from organizer_private.task_dependencies d join organizer_private.entries e on e.id = d.prerequisite_id
        where d.owner_id = owner and d.task_id = saved.id and not e.done) then
      raise exception 'Finish all prerequisites before completing this task.';
    end if;
  elsif exists (select 1 from organizer_private.task_dependencies d join organizer_private.entries e on e.id = d.task_id
      where d.owner_id = owner and d.prerequisite_id = saved.id and e.done) then
    raise exception 'Reopen the completed dependent tasks first.';
  end if;

  result := organizer_private.entry_json(saved);
  update organizer_private.receipts r set result = organizer_private.entry_json(saved)
    where r.owner_id = owner and r.request_id = request;
  return result;
end;
$$;

revoke all on function organizer_private.save_entry_base(uuid, jsonb),
  organizer_private.save_entry(uuid, jsonb) from public, anon, authenticated, service_role;
