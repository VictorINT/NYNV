create table organizer_private.rooms (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  goal text not null check (char_length(btrim(goal)) between 1 and 500),
  created_at timestamptz not null default now()
);

create table organizer_private.room_members (
  room_id uuid not null references organizer_private.rooms(id) on delete cascade,
  account_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (room_id, account_id)
);

create index room_members_account on organizer_private.room_members(account_id) where left_at is null;

create table organizer_private.room_invites (
  room_id uuid not null references organizer_private.rooms(id) on delete cascade,
  email text not null check (char_length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+$'),
  primary key (room_id, email)
);
create index room_invites_email on organizer_private.room_invites(email);

create table organizer_private.room_updates (
  room_id uuid not null,
  author_id uuid not null,
  id uuid not null,
  progress integer not null check (progress between 0 and 100),
  note text check (char_length(note) <= 1200),
  created_at timestamptz not null default now(),
  primary key (room_id, author_id, id),
  foreign key (room_id, author_id) references organizer_private.room_members(room_id, account_id) on delete cascade
);
create index room_updates_timeline on organizer_private.room_updates(room_id, created_at desc, id);
create index room_updates_member on organizer_private.room_updates(room_id, author_id, created_at desc, id);

alter table organizer_private.rooms enable row level security;
alter table organizer_private.room_members enable row level security;
alter table organizer_private.room_invites enable row level security;
alter table organizer_private.room_updates enable row level security;
revoke all on organizer_private.rooms, organizer_private.room_members,
  organizer_private.room_invites, organizer_private.room_updates from public, anon, authenticated, service_role;

create function public.organizer_rooms(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  account uuid := organizer_private.google_owner();
  account_email text;
  room uuid;
  request uuid;
  details organizer_private.rooms;
  member boolean;
  target text;
  progress_value integer;
  update_note text;
  saved organizer_private.room_updates;
begin
  if auth.role() is distinct from 'authenticated' or account is null then
    raise exception 'Sign in with an authorized Google account.' using errcode = '42501';
  end if;
  select lower(u.email) into strict account_email from auth.users u where u.id = account;

  if action = 'list' then
    return jsonb_build_object(
      'rooms', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'goal', r.goal) order by r.created_at desc)
        from organizer_private.rooms r join organizer_private.room_members m on m.room_id = r.id
        where m.account_id = account and m.left_at is null), '[]'::jsonb),
      'invites', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title) order by r.created_at desc)
        from organizer_private.rooms r join organizer_private.room_invites i on i.room_id = r.id
        where i.email = account_email), '[]'::jsonb)
    );
  end if;

  room := (payload->>'room_id')::uuid;
  if action = 'create' then
    insert into organizer_private.rooms(id, owner_id, title, goal)
      values(room, account, btrim(payload->>'title'), btrim(payload->>'goal'))
      on conflict (id) do nothing;
    if not exists (select 1 from organizer_private.rooms r where r.id = room and r.owner_id = account
      and r.title = btrim(payload->>'title') and r.goal = btrim(payload->>'goal')) then
      raise exception 'This request ID has already been used.' using errcode = '42501';
    end if;
    insert into organizer_private.room_members(room_id, account_id)
      values (room, account) on conflict do nothing;
    return to_jsonb(room);
  end if;

  -- Serialize membership changes and posts for the same room.
  if action = 'get' then
    select * into details from organizer_private.rooms r where r.id = room;
  else
    select * into details from organizer_private.rooms r where r.id = room for update;
  end if;
  select exists (select 1 from organizer_private.room_members m where
    m.room_id = room and m.account_id = account and m.left_at is null) into member;

  if action in ('accept', 'decline') then
    delete from organizer_private.room_invites i where i.room_id = room and i.email = account_email;
    if not found and not (action = 'accept' and member) then
      raise exception 'This invitation is no longer available.' using errcode = '42501';
    end if;
    if action = 'accept' then
      insert into organizer_private.room_members(room_id, account_id)
        values(room, account)
        on conflict (room_id, account_id) do update set left_at = null, joined_at = now()
          where room_members.left_at is not null;
    end if;
    return 'true'::jsonb;
  end if;

  if not member then
    if action = 'get' and exists (
      select 1 from organizer_private.room_invites i where i.room_id = room and i.email = account_email
    ) then
      return jsonb_build_object('status', 'invited', 'id', details.id, 'title', details.title);
    end if;
    raise exception 'This room is unavailable to your account.' using errcode = '42501';
  end if;

  if action = 'invite' or action = 'cancel_invite' then
    if details.owner_id is distinct from account then
      raise exception 'Only the room owner can manage invitations.' using errcode = '42501';
    end if;
    target := lower(btrim(payload->>'email'));
    if coalesce(target, '') !~ '^[^[:space:]@]+@[^[:space:]@]+$' or char_length(target) > 254 then
      raise exception 'Enter a valid Google account email.';
    end if;
    if action = 'cancel_invite' then
      delete from organizer_private.room_invites i where i.room_id = room and i.email = target;
    else
      if not organizer_private.invited_email(target) then
        raise exception 'This email needs an organizer invitation first.';
      end if;
      if exists (select 1 from organizer_private.room_members m join auth.users u on u.id = m.account_id
        where m.room_id = room and m.left_at is null and lower(u.email) = target) then
        raise exception 'This person is already a room member.';
      end if;
      insert into organizer_private.room_invites(room_id,email) values(room,target) on conflict do nothing;
    end if;
    return 'true'::jsonb;
  elsif action = 'leave' then
    if details.owner_id = account then raise exception 'The room owner cannot leave.'; end if;
    update organizer_private.room_members m set left_at = now()
      where m.room_id = room and m.account_id = account;
    return 'true'::jsonb;
  elsif action = 'post' then
    request := (payload->>'request_id')::uuid;
    if jsonb_typeof(payload->'progress') is distinct from 'number' or (payload->>'progress') !~ '^(0|[1-9][0-9]?|100)$' then
      raise exception 'Enter a whole number from 0 to 100.';
    end if;
    progress_value := (payload->>'progress')::integer;
    update_note := nullif(btrim(payload->>'note'), '');
    insert into organizer_private.room_updates(room_id,author_id,id,progress,note)
      values(room,account,request,progress_value,update_note)
      on conflict do nothing;
    select * into strict saved from organizer_private.room_updates u
      where u.room_id = room and u.author_id = account and u.id = request;
    if saved.progress <> progress_value or saved.note is distinct from update_note then
      raise exception 'This request ID has already been used.';
    end if;
    return to_jsonb(request);
  elsif action = 'get' then
    return jsonb_build_object('status', 'member', 'id', details.id, 'title', details.title, 'goal', details.goal,
      'is_owner', details.owner_id = account,
      'pending', case when details.owner_id = account then coalesce((
        select jsonb_agg(i.email order by i.email) from organizer_private.room_invites i where i.room_id = room
      ), '[]'::jsonb) else '[]'::jsonb end,
      'members', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.account_id, 'name', split_part(u.email, '@', 1),
          'is_you', m.account_id = account, 'is_owner', m.account_id = details.owner_id, 'progress', recent.progress
        ) order by (m.account_id = account) desc, m.joined_at)
        from organizer_private.room_members m join auth.users u on u.id = m.account_id
        left join lateral (
          select p.progress from organizer_private.room_updates p
          where p.room_id = room and p.author_id = m.account_id order by p.created_at desc, p.id limit 1
        ) recent on true
        where m.room_id = room and m.left_at is null), '[]'::jsonb),
      'updates', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', p.id, 'author_id', p.author_id, 'name', split_part(u.email, '@', 1), 'is_you', p.author_id = account,
          'progress', p.progress, 'note', p.note, 'created_at', p.created_at
        ) order by p.created_at desc, p.id)
        from (select * from organizer_private.room_updates v where v.room_id = room
              order by v.created_at desc, v.id limit 50) p join auth.users u on u.id = p.author_id
      ), '[]'::jsonb)
    );
  end if;
  raise exception 'Unknown room action.';
end;
$$;
revoke all on function public.organizer_rooms(text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer_rooms(text,jsonb) to authenticated;
