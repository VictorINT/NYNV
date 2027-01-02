create table organizer_private.focus_activities (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  source_url text check (char_length(source_url) <= 2000 and source_url ~ '^https://[^[:space:]]+$'),
  original_request jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, id)
);

create table organizer_private.focus_pieces (
  owner_id uuid not null,
  activity_id uuid not null,
  position integer not null check (position between 1 and 120),
  minutes integer not null check (minutes between 1 and 180),
  label text check (char_length(btrim(label)) between 1 and 200),
  offset_minutes integer check (offset_minutes between 0 and 1440),
  primary key (owner_id, activity_id, position),
  foreign key (owner_id, activity_id) references organizer_private.focus_activities(owner_id, id) on delete cascade,
  check ((label is null) <> (offset_minutes is null))
);

create table organizer_private.focus_slots (
  owner_id uuid not null references auth.users(id) on delete cascade,
  day date not null check (day between date '1900-01-01' and date '2200-12-31'),
  start_time time not null,
  minutes integer not null check (minutes between 1 and 180),
  activity_id uuid,
  position integer,
  completed_at timestamptz,
  primary key (owner_id, day),
  foreign key (owner_id, activity_id, position) references organizer_private.focus_pieces(owner_id, activity_id, position),
  check ((activity_id is null) = (position is null)),
  check (completed_at is null or activity_id is not null),
  check (extract(hour from start_time) * 60 + extract(minute from start_time) + minutes <= 1440)
);
create unique index focus_completion on organizer_private.focus_slots(owner_id, activity_id, position)
  where completed_at is not null;

alter table organizer_private.focus_activities enable row level security;
alter table organizer_private.focus_pieces enable row level security;
alter table organizer_private.focus_slots enable row level security;
revoke all on organizer_private.focus_activities, organizer_private.focus_pieces, organizer_private.focus_slots
  from public, anon, authenticated, service_role;

create function organizer_private.next_focus_piece(account uuid, activity uuid) returns organizer_private.focus_pieces
language sql stable set search_path = '' as $$
  select p.* from organizer_private.focus_pieces p
  where p.owner_id = account and p.activity_id = activity and not exists (
    select 1 from organizer_private.focus_slots s
    where s.owner_id = account and s.activity_id = p.activity_id and s.position = p.position and s.completed_at is not null
  )
  order by p.position limit 1
$$;
revoke all on function organizer_private.next_focus_piece(uuid, uuid) from public, anon, authenticated, service_role;

create function public.organizer_focus(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  account uuid := organizer_private.google_owner();
  local_day date := (now() at time zone 'Europe/Bucharest')::date;
  first_day date;
  last_day date;
  block_time time;
  budget integer;
  title text;
  source text;
  activity uuid;
  slot organizer_private.focus_slots;
  piece organizer_private.focus_pieces;
  total_minutes integer;
  chunk_minutes integer;
  requested_position integer;
  affected integer;
begin
  if account is null or (auth.role() is distinct from 'authenticated' and
    (auth.role() is distinct from 'service_role' or action is distinct from 'create_activity')) then
    raise exception 'Sign in to your organizer.' using errcode = '42501';
  end if;

  if action = 'read' then
    first_day := (payload->>'from')::date;
    last_day := (payload->>'through')::date;
    if first_day is null or last_day is null or last_day - first_day not between 0 and 62 then
      raise exception 'Choose a calendar range of up to 63 days.';
    end if;
    return jsonb_build_object(
      'slots', coalesce((select jsonb_agg(jsonb_build_object(
        'day', s.day, 'time', to_char(s.start_time, 'HH24:MI'), 'minutes', s.minutes,
        'activity_id', s.activity_id, 'title', a.title, 'source_url', a.source_url, 'completed', s.completed_at is not null,
        'piece', case when p.position is not null then to_jsonb(p) - 'owner_id' - 'activity_id' end
      ) order by s.day)
        from organizer_private.focus_slots s
        left join organizer_private.focus_activities a on a.owner_id = s.owner_id and a.id = s.activity_id
        left join organizer_private.focus_pieces p on p.owner_id = s.owner_id and p.activity_id = s.activity_id and p.position = s.position
        where s.owner_id = account and s.day between first_day and last_day), '[]'::jsonb),
      'activities', case when payload->'include_activities' = 'true'::jsonb then coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', a.id, 'title', a.title, 'source_url', a.source_url,
          'total', (select count(*) from organizer_private.focus_pieces p where p.owner_id = account and p.activity_id = a.id),
          'done', (select count(*) from organizer_private.focus_slots s where s.owner_id = account and s.activity_id = a.id and s.completed_at is not null),
          'next', case when n.position is not null then to_jsonb(n) - 'owner_id' - 'activity_id' end
        ) order by a.created_at desc, a.id)
        from organizer_private.focus_activities a
        left join lateral organizer_private.next_focus_piece(account, a.id) n on true
        where a.owner_id = account), '[]'::jsonb) else '[]'::jsonb end
    );
  end if;

  -- Serialize writes per organizer so retries and competing daily choices agree.
  perform 1 from auth.users u where u.id = account for no key update;

  if action = 'create_activity' then
    activity := (payload->>'request_id')::uuid;
    title := btrim(payload->>'title');
    source := nullif(btrim(payload->>'source_url'), '');
    if activity is null or coalesce(char_length(title), 0) not between 1 and 200 then
      raise exception 'Enter an activity title.';
    end if;
    if source is not null and (char_length(source) > 2000 or source !~ '^https://[^[:space:]]+$') then
      raise exception 'Enter an HTTPS source link.';
    end if;

    insert into organizer_private.focus_activities(owner_id,id,title,source_url,original_request)
      values(account,activity,title,source,payload) on conflict do nothing;
    if not found then
      if not exists (select 1 from organizer_private.focus_activities a
        where a.owner_id = account and a.id = activity and a.original_request = payload) then
        raise exception 'This request ID has already been used.';
      end if;
      return to_jsonb(activity);
    end if;

    if payload ? 'steps' then
      if jsonb_typeof(payload->'steps') is distinct from 'array' or jsonb_array_length(payload->'steps') not between 1 and 120 then
        raise exception 'Enter between 1 and 120 steps.';
      end if;
      if exists (select 1 from jsonb_array_elements(payload->'steps') item(value) where
        jsonb_typeof(item.value->'label') is distinct from 'string' or
        char_length(btrim(item.value->>'label')) not between 1 and 200 or
        jsonb_typeof(item.value->'minutes') is distinct from 'number' or
        (item.value->>'minutes') !~ '^[1-9][0-9]{0,2}$' or (item.value->>'minutes')::integer > 180) then
        raise exception 'Give each step a name and a duration from 1 to 180 minutes.';
      end if;
      insert into organizer_private.focus_pieces(owner_id,activity_id,position,minutes,label)
        select account, activity, item.idx::integer, (item.value->>'minutes')::integer, btrim(item.value->>'label')
        from jsonb_array_elements(payload->'steps') with ordinality item(value, idx);
    else
      total_minutes := (payload->>'total_minutes')::integer;
      chunk_minutes := (payload->>'chunk_minutes')::integer;
      if total_minutes is null or chunk_minutes is null or total_minutes not between 1 and 1440
        or chunk_minutes not between 1 and 180 or (total_minutes + chunk_minutes - 1) / chunk_minutes > 120 then
        raise exception 'Use a total duration up to 1,440 minutes and at most 120 pieces.';
      end if;
      insert into organizer_private.focus_pieces(owner_id,activity_id,position,minutes,offset_minutes)
        select account, activity, offset_min / chunk_minutes + 1, least(chunk_minutes, total_minutes - offset_min), offset_min
        from generate_series(0, total_minutes - 1, chunk_minutes) as offsets(offset_min);
    end if;
    return to_jsonb(activity);
  elsif action = 'schedule' then
    first_day := (payload->>'from')::date;
    last_day := (payload->>'through')::date;
    if first_day is null or last_day is null or first_day < local_day or last_day - first_day not between 0 and 90 then
      raise exception 'Choose today or a future date and a range of up to 91 days.';
    end if;
    if coalesce(payload->>'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Enter a start time.'; end if;
    block_time := (payload->>'time')::time;
    budget := (payload->>'minutes')::integer;
    if budget is null or budget not between 1 and 180 or extract(hour from block_time) * 60 + extract(minute from block_time) + budget > 1440 then
      raise exception 'Use a duration from 1 to 180 minutes that ends by midnight.';
    end if;
    insert into organizer_private.focus_slots as stored(owner_id,day,start_time,minutes)
      select account, first_day + seq.idx, block_time, budget from generate_series(0, last_day - first_day) seq(idx)
      on conflict (owner_id,day) do update set start_time = excluded.start_time, minutes = excluded.minutes
      where stored.activity_id is null and stored.completed_at is null;
    get diagnostics affected = row_count;
    return to_jsonb(affected);
  elsif action in ('choose', 'complete', 'clear') then
    first_day := (payload->>'day')::date;
    select * into slot from organizer_private.focus_slots s where s.owner_id = account and s.day = first_day;
    if not found then raise exception 'No focus slot exists on this day.'; end if;
    if first_day > local_day then raise exception 'Choose an activity on the day of the session.'; end if;
    activity := (payload->>'activity_id')::uuid;
    requested_position := (payload->>'position')::integer;
    if slot.completed_at is not null then
      if action = 'complete' and activity = slot.activity_id and requested_position = slot.position then return 'true'::jsonb; end if;
      raise exception 'This day’s focus session is already complete.';
    end if;
    if action = 'clear' then
      update organizer_private.focus_slots s set activity_id = null, position = null where s.owner_id = account and s.day = first_day;
      return 'true'::jsonb;
    end if;
    select * into piece from organizer_private.next_focus_piece(account, activity) p;
    if piece.position is null or requested_position is distinct from piece.position or piece.minutes > slot.minutes then
      raise exception 'That piece is no longer available for this slot. Refresh and choose again.';
    end if;
    if action = 'choose' then
      update organizer_private.focus_slots s set activity_id = activity, position = piece.position
        where s.owner_id = account and s.day = first_day;
    else
      if slot.activity_id is distinct from activity or slot.position is distinct from piece.position then
        raise exception 'Choose this piece before marking it complete.';
      end if;
      update organizer_private.focus_slots s set completed_at = clock_timestamp() where s.owner_id = account and s.day = first_day;
      update organizer_private.focus_slots s set activity_id = null, position = null where s.owner_id = account
        and s.activity_id = activity and s.position = piece.position and s.completed_at is null;
    end if;
    return 'true'::jsonb;
  end if;
  raise exception 'Unknown focus session action.';
end;
$$;
revoke all on function public.organizer_focus(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer_focus(text, jsonb) to authenticated, service_role;
