create table organizer_private.journal_entries (
  owner_id uuid not null references auth.users(id) on delete cascade,
  journal text not null check (journal in ('public', 'private')),
  id uuid not null,
  day date not null check (day between date '1900-01-01' and date '2200-12-31'),
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 20000 and body ~ '[^[:space:]]'),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, journal, id)
);
create index journal_entries_by_day on organizer_private.journal_entries(owner_id, journal, day desc, id);
alter table organizer_private.journal_entries enable row level security;
revoke all on organizer_private.journal_entries from public, anon, authenticated, service_role;

create function organizer_private.journal(owner uuid, journal_name text, action text, payload jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  target uuid;
  saved organizer_private.journal_entries;
  entry_day date;
  entry_title text;
  entry_body text;
  expected timestamptz;
  offset_rows integer;
begin
  if action = 'list' then
    offset_rows := coalesce((payload->>'offset')::integer, 0);
    if offset_rows < 0 then raise exception 'Choose a valid journal page.'; end if;
    return coalesce((select jsonb_agg(to_jsonb(row) - 'owner_id' - 'journal' order by row.day desc, row.id)
      from (
        select j.* from organizer_private.journal_entries j
        where j.owner_id = owner and j.journal = journal_name
        order by j.day desc, j.id limit 11 offset offset_rows
      ) row), '[]'::jsonb);
  end if;

  target := (payload->>'id')::uuid;
  if target is null then raise exception 'Choose a journal entry.'; end if;
  expected := (payload->>'updated_at')::timestamptz;

  if action = 'save' then
    if jsonb_typeof(payload->'day') is distinct from 'string' or (payload->>'day') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or jsonb_typeof(payload->'title') is distinct from 'string'
      or jsonb_typeof(payload->'body') is distinct from 'string' then
      raise exception 'Enter a date, title and journal text.';
    end if;
    entry_day := (payload->>'day')::date;
    entry_title := btrim(payload->>'title');
    entry_body := payload->>'body';
    if char_length(entry_title) not between 1 and 120 or entry_title !~ '[^[:space:]]'
      or char_length(entry_body) not between 1 and 20000 or entry_body !~ '[^[:space:]]' then
      raise exception 'Enter a title and journal text within the limits.';
    end if;

    if expected is null then
      insert into organizer_private.journal_entries(owner_id,journal,id,day,title,body)
        values (owner,journal_name,target,entry_day,entry_title,entry_body) on conflict do nothing returning * into saved;
    else
      update organizer_private.journal_entries j
        set day = entry_day, title = entry_title, body = entry_body, updated_at = clock_timestamp()
        where j.owner_id = owner and j.journal = journal_name and j.id = target and j.updated_at = expected
        returning * into saved;
    end if;
    if not found then
      select * into saved from organizer_private.journal_entries j
        where j.owner_id = owner and j.journal = journal_name and j.id = target
          and j.day = entry_day and j.title = entry_title and j.body = entry_body;
      if not found then raise exception 'This entry changed. Reload the journal and try again.'; end if;
    end if;
    return to_jsonb(saved) - 'owner_id' - 'journal';
  elsif action = 'delete' and expected is not null then
    delete from organizer_private.journal_entries j
      where j.owner_id = owner and j.journal = journal_name and j.id = target and j.updated_at = expected;
    if not found and exists (select 1 from organizer_private.journal_entries j
        where j.owner_id = owner and j.journal = journal_name and j.id = target) then
      raise exception 'This entry changed. Reload the journal and try again.';
    end if;
    return 'true'::jsonb;
  end if;
  raise exception 'Unknown journal action.';
end;
$$;

-- The existing Recovery entry point validates the Google session and the vault token
-- before handing any protected operation to this dispatcher.
alter function organizer_private.organizer_recovery(text, jsonb) rename to organizer_recovery_checkins;
create function organizer_private.organizer_recovery(action text, payload jsonb) returns jsonb
language plpgsql set search_path = '' as $$
begin
  case action
    when 'journal_list' then return organizer_private.journal(organizer_private.google_owner(), 'private', 'list', payload);
    when 'journal_save' then return organizer_private.journal(organizer_private.google_owner(), 'private', 'save', payload);
    when 'journal_delete' then return organizer_private.journal(organizer_private.google_owner(), 'private', 'delete', payload);
    else return organizer_private.organizer_recovery_checkins(action, payload);
  end case;
end;
$$;

create function public.organizer_journal(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := organizer_private.google_owner();
begin
  if owner is null or auth.role() is distinct from 'authenticated' or auth.uid() is distinct from owner then
    raise exception 'Owner access is required.' using errcode = '42501';
  end if;
  return organizer_private.journal(owner, 'public', action, payload);
end;
$$;

revoke all on function organizer_private.journal(uuid, text, text, jsonb),
  organizer_private.organizer_recovery(text, jsonb), organizer_private.organizer_recovery_checkins(text, jsonb),
  public.organizer_journal(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer_journal(text, jsonb) to authenticated;
