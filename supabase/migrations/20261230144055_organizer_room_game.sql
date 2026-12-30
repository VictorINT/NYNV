create table organizer_private.room_positions (
  room_id uuid not null,
  account_id uuid not null,
  x real not null check (x between 5 and 95),
  y real not null check (y between 10 and 90),
  seen_at timestamptz not null default clock_timestamp(),
  primary key (room_id, account_id),
  foreign key (room_id, account_id) references organizer_private.room_members(room_id, account_id) on delete cascade
);

create table organizer_private.room_corner_shares (
  room_id uuid not null,
  account_id uuid not null,
  viewer_id uuid not null,
  resolution_ids uuid[] not null default '{}' check (cardinality(resolution_ids) <= 100),
  health_day date,
  steps integer check (steps between 0 and 1000000),
  sleep_minutes integer check (sleep_minutes between 0 and 1440),
  resting_bpm integer check (resting_bpm between 1 and 300),
  primary key (room_id, account_id, viewer_id),
  check (account_id <> viewer_id),
  foreign key (room_id, account_id) references organizer_private.room_members(room_id, account_id) on delete cascade,
  foreign key (room_id, viewer_id) references organizer_private.room_members(room_id, account_id) on delete cascade
);

alter table organizer_private.room_positions enable row level security;
alter table organizer_private.room_corner_shares enable row level security;
revoke all on organizer_private.room_positions, organizer_private.room_corner_shares from public, anon, authenticated, service_role;

-- Expired health values are never returned, even before cleanup has run.
create function organizer_private.purge_corner_health() returns void
language sql set search_path = '' as $$
  update organizer_private.room_corner_shares
    set health_day = null, steps = null, sleep_minutes = null, resting_bpm = null
    where health_day < (now() at time zone 'Europe/Bucharest')::date
$$;
revoke all on function organizer_private.purge_corner_health() from public, anon, authenticated, service_role;

create function organizer_private.clear_room_presence_on_leave() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from organizer_private.room_positions where room_id = new.room_id and account_id = new.account_id;
  delete from organizer_private.room_corner_shares where room_id = new.room_id
    and (account_id = new.account_id or viewer_id = new.account_id);
  return new;
end;
$$;
create trigger clear_room_presence_on_leave after update of left_at on organizer_private.room_members for each row
  when (new.left_at is not null and old.left_at is null) execute function organizer_private.clear_room_presence_on_leave();

create function organizer_private.clear_corner_health_on_disconnect() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update organizer_private.room_corner_shares set health_day = null, steps = null, sleep_minutes = null, resting_bpm = null
    where account_id = old.owner_id and health_day is not null;
  return old;
end;
$$;
create trigger clear_corner_health_on_disconnect after delete on organizer_private.google_health_connections for each row
  execute function organizer_private.clear_corner_health_on_disconnect();

create function public.organizer_room_game(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  account uuid := organizer_private.google_owner();
  room uuid := (payload->>'room_id')::uuid;
  partner uuid := (payload->>'partner_id')::uuid;
  local_day date := (now() at time zone 'Europe/Bucharest')::date;
  selection uuid[];
  share organizer_private.room_corner_shares;
  steps_value integer;
  sleep_value integer;
  bpm_value integer;
begin
  if auth.role() is distinct from 'authenticated' or account is null then
    raise exception 'Sign in with an authorized Google account.' using errcode = '42501';
  end if;
  -- Use the room row for the same lock as organizer_rooms. Pulses only lock the
  -- caller's active membership, which also serializes them with a leave.
  if action <> 'pulse' then
    perform 1 from organizer_private.rooms r where r.id = room for update;
  else
    perform 1 from organizer_private.room_members m where m.room_id = room and m.account_id = account and m.left_at is null for update;
  end if;
  if not exists (select 1 from organizer_private.room_members m where m.room_id = room
    and m.account_id = account and m.left_at is null) then
    raise exception 'This room is unavailable to your account.' using errcode = '42501';
  end if;

  if action = 'pulse' then
    insert into organizer_private.room_positions(room_id, account_id, x, y)
      values(room, account, (payload->>'x')::real, (payload->>'y')::real)
      on conflict (room_id, account_id) do update set x = excluded.x, y = excluded.y, seen_at = clock_timestamp();
    return coalesce((select jsonb_agg(jsonb_build_object('id', m.account_id, 'name', split_part(u.email, '@', 1),
          'is_you', m.account_id = account, 'is_owner', m.account_id = r.owner_id, 'x', p.x, 'y', p.y) order by m.account_id)
      from organizer_private.room_members m join auth.users u on u.id = m.account_id
      join organizer_private.rooms r on r.id = m.room_id
      left join organizer_private.room_positions p on p.room_id = m.room_id and p.account_id = m.account_id
        and p.seen_at >= clock_timestamp() - interval '8 seconds'
      where m.room_id = room and m.left_at is null), '[]'::jsonb);
  end if;

  if partner is null or partner = account or not exists (
    select 1 from organizer_private.room_members m where m.room_id = room and m.account_id = partner and m.left_at is null
  ) or not organizer_private.authorized_google_account(partner) then
    raise exception 'Choose another current room member.' using errcode = '42501';
  end if;

  if action = 'corner' then
    select * into share from organizer_private.room_corner_shares s
      where s.room_id = room and s.account_id = partner and s.viewer_id = account;
    return jsonb_build_object('resolutions', coalesce((
      select jsonb_agg(jsonb_build_object('title', e.title, 'notes', e.notes) order by e.created_at desc, e.id)
      from organizer_private.entries e where e.owner_id = partner and e.kind = 'resolution' and e.id = any(share.resolution_ids)
    ), '[]'::jsonb), 'health', case when share.health_day = local_day then jsonb_build_object(
      'date', share.health_day, 'steps', share.steps, 'lastNightSleepMinutes', share.sleep_minutes, 'restingBpm', share.resting_bpm
    ) end);
  elsif action = 'sharing' then
    select * into share from organizer_private.room_corner_shares s
      where s.room_id = room and s.account_id = account and s.viewer_id = partner;
    return jsonb_build_object('resolution_ids', coalesce(share.resolution_ids, '{}'::uuid[]),
      'health_shared_today', coalesce(share.health_day = local_day, false));
  elsif action = 'save_resolutions' then
    if jsonb_typeof(payload->'resolution_ids') is distinct from 'array' or jsonb_array_length(payload->'resolution_ids') > 100 then
      raise exception 'Choose up to 100 resolutions.';
    end if;
    select coalesce(array_agg(distinct item.resolution_id::uuid), '{}'::uuid[]) into selection
      from jsonb_array_elements_text(payload->'resolution_ids') as item(resolution_id);
    if exists (select 1 from unnest(selection) as picked(resolution_id) where not exists (
      select 1 from organizer_private.entries e where e.id = picked.resolution_id and e.owner_id = account and e.kind = 'resolution'
    )) then raise exception 'You can only share your own resolutions.'; end if;
    insert into organizer_private.room_corner_shares(room_id,account_id,viewer_id,resolution_ids)
      values (room,account,partner,selection)
      on conflict (room_id,account_id,viewer_id) do update set resolution_ids = excluded.resolution_ids;
  elsif action = 'share_health' then
    if (payload->>'date')::date is distinct from local_day then raise exception 'Reload today’s health preview.'; end if;
    steps_value := (payload->>'steps')::integer;
    sleep_value := (payload->>'sleep')::integer;
    bpm_value := (payload->>'resting_hr')::integer;
    if num_nonnulls(steps_value, sleep_value, bpm_value) = 0 then raise exception 'Select at least one health metric.'; end if;
    perform 1 from organizer_private.google_health_connections g where g.owner_id = account for key share;
    if not found then
      raise exception 'Connect Google Health before sharing a preview.';
    end if;
    insert into organizer_private.room_corner_shares(room_id,account_id,viewer_id,health_day,steps,sleep_minutes,resting_bpm)
      values (room,account,partner,local_day,steps_value,sleep_value,bpm_value)
      on conflict (room_id,account_id,viewer_id) do update set health_day = excluded.health_day,
        steps = excluded.steps, sleep_minutes = excluded.sleep_minutes, resting_bpm = excluded.resting_bpm;
  elsif action = 'revoke_health' then
    update organizer_private.room_corner_shares s set health_day = null, steps = null, sleep_minutes = null, resting_bpm = null
      where s.room_id = room and s.account_id = account and s.viewer_id = partner;
  else
    raise exception 'Unknown room action.';
  end if;
  return 'true'::jsonb;
end;
$$;

revoke all on function public.organizer_room_game(text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer_room_game(text,jsonb) to authenticated;

-- The existing production project already uses pg_cron for reminders. Local
-- databases without pg_cron still enforce the read-time expiry above.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('organizer-expire-corner-health', '*/10 * * * *', 'select organizer_private.purge_corner_health()');
  end if;
end;
$$;
