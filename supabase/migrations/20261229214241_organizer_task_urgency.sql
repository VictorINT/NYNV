alter table organizer_private.entries add column task_urgent boolean not null default false
  check (kind = 'task' or not task_urgent);

create or replace function organizer_private.track_task_completion() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind <> 'task' then
    new.task_urgent := false;
  end if;
  if not new.done or new.kind <> 'task' then
    new.task_completed_at := null;
  elsif tg_op = 'INSERT' or not old.done then
    new.task_completed_at := now();
  end if;
  return new;
end;
$$;

create or replace function organizer_private.entry_json(entry organizer_private.entries) returns jsonb
language sql stable set search_path = '' as $$
  select (to_jsonb(entry) - 'owner_id' - 'reminder_revision' - 'task_points' - 'task_reason' - 'task_parent_id' - 'task_relation' - 'task_completed_at' - 'task_urgent') ||
    case when entry.kind = 'task' then jsonb_build_object(
      'task_points', entry.task_points, 'task_reason', entry.task_reason,
      'task_parent_id', entry.task_parent_id, 'task_relation', entry.task_relation,
      'task_completed_at', entry.task_completed_at, 'task_urgent', entry.task_urgent,
      'postponement_count', (select count(*) from organizer_private.task_postponements p where p.owner_id = entry.owner_id and p.task_id = entry.id),
      'depends_on', coalesce((select jsonb_agg(d.prerequisite_id order by d.prerequisite_id)
        from organizer_private.task_dependencies d where d.owner_id = entry.owner_id and d.task_id = entry.id), '[]'::jsonb)
    ) else '{}'::jsonb end
$$;

-- Continue to use the organizer's shared write lock and request receipts.
create or replace function organizer_private.save_entry(owner uuid, item jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  request uuid := (item->>'request_id')::uuid;
  cached organizer_private.receipts;
  previous organizer_private.entries;
  saved organizer_private.entries;
  response jsonb;
  refresh_receipt boolean := false;
  change_urgency boolean := item ? 'task_urgent';
  reason text := nullif(btrim(item->>'postponement_reason'), '');
begin
  select * into cached from organizer_private.receipts r where r.owner_id = owner and r.request_id = request;
  if found then
    if cached.input <> item then raise exception 'Identificatorul cererii este deja folosit.'; end if;
    return cached.result;
  end if;
  if change_urgency and jsonb_typeof(item->'task_urgent') <> 'boolean' then
    raise exception 'Choose whether the task is urgent.';
  end if;
  if item ? 'day' then
    select * into previous from organizer_private.entries e
      where e.owner_id = owner and e.id = (item->>'id')::uuid and e.kind = 'task';
  end if;

  response := organizer_private.save_task_workflow(owner, item);
  if change_urgency then
    update organizer_private.entries e set task_urgent = (item->>'task_urgent')::boolean
      where e.owner_id = owner and e.id = (response->>'id')::uuid and e.kind = 'task'
      returning * into saved;
    if not found then raise exception 'Urgency is only available for tasks.'; end if;
  elsif previous.day is not null and not previous.done then
    select * into strict saved from organizer_private.entries e where e.owner_id = owner and e.id = (response->>'id')::uuid;
  end if;
  if previous.day is not null and not previous.done then
    if saved.kind = 'task' and not saved.done and (saved.day is null or saved.day > previous.day) then
      if char_length(reason) > 2000 then raise exception 'Use at most 2,000 characters for the postponement reason.'; end if;
      insert into organizer_private.task_postponements(owner_id,task_id,request_id,previous_day,next_day,reason)
        values (owner,saved.id,request,previous.day,saved.day,reason);
      refresh_receipt := true;
    end if;
  end if;
  if change_urgency or refresh_receipt then
    response := organizer_private.entry_json(saved);
    update organizer_private.receipts r set result = response
      where r.owner_id = owner and r.request_id = request;
  end if;
  return response;
end;
$$;
