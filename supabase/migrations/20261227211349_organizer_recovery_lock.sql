create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table organizer_private.recovery_locks (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  password_hash text not null,
  failures integer not null default 0,
  retry_after timestamptz
);

create table organizer_private.recovery_unlocks (
  owner_id uuid not null references organizer_private.recovery_locks(owner_id) on delete cascade,
  login_session text not null,
  token_hash bytea not null,
  expires_at timestamptz not null,
  primary key (owner_id, login_session)
);

alter table organizer_private.recovery_locks enable row level security;
alter table organizer_private.recovery_unlocks enable row level security;
revoke all on organizer_private.recovery_locks, organizer_private.recovery_unlocks
  from public, anon, authenticated, service_role;

alter function public.organizer_recovery(text, jsonb) set schema organizer_private;
revoke all on function organizer_private.organizer_recovery(text, jsonb) from public, anon, authenticated, service_role;

create function public.organizer_recovery(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := organizer_private.google_owner();
  session_key text := auth.jwt()->>'session_id';
  password text := payload->>'password';
  token text := payload->>'token';
  supplied_hash bytea;
  lock_row organizer_private.recovery_locks;
  session_expires timestamptz;
begin
  if owner is null or auth.role() is distinct from 'authenticated' or auth.uid() is distinct from owner
    or coalesce(session_key, '') = '' then
    raise exception 'Owner access is required.' using errcode = '42501';
  end if;

  if action = 'status' then
    return jsonb_build_object('configured', exists(
      select 1 from organizer_private.recovery_locks l where l.owner_id = owner));
  elsif action = 'setup' then
    if exists (select 1 from organizer_private.recovery_locks l where l.owner_id = owner) then
      return jsonb_build_object('status', 'configured');
    end if;
    if jsonb_typeof(payload->'password') is distinct from 'string' or char_length(password) < 10
      or octet_length(password) > 72 or password !~ '[^[:space:]]' then
      return jsonb_build_object('status', 'weak');
    end if;
    insert into organizer_private.recovery_locks (owner_id, password_hash)
      values (owner, extensions.crypt(password, extensions.gen_salt('bf', 12)))
      on conflict do nothing;
    if not found then return jsonb_build_object('status', 'configured'); end if;
  elsif action = 'unlock' then
    select * into lock_row from organizer_private.recovery_locks l where l.owner_id = owner for update;
    if not found then return jsonb_build_object('status', 'setup'); end if;
    if lock_row.retry_after > now() then return jsonb_build_object('status', 'rate_limited'); end if;
    if jsonb_typeof(payload->'password') is distinct from 'string' or octet_length(password) > 72
      or extensions.crypt(password, lock_row.password_hash) is distinct from lock_row.password_hash then
      update organizer_private.recovery_locks l set
        failures = case when l.retry_after is not null then 1 else l.failures + 1 end,
        retry_after = case when l.retry_after is null and l.failures >= 4 then now() + interval '1 minute' end
      where l.owner_id = owner returning * into lock_row;
      return jsonb_build_object('status', case when lock_row.retry_after is null then 'invalid' else 'rate_limited' end);
    end if;
    update organizer_private.recovery_locks l set failures = 0, retry_after = null where l.owner_id = owner;
  else
    if coalesce(token, '') !~ '^[0-9a-f]{64}$' then
      raise exception 'Recovery is locked.' using errcode = '42501';
    end if;
    supplied_hash := extensions.digest(token, 'sha256');
    if action = 'lock' then
      delete from organizer_private.recovery_unlocks u
        where u.owner_id = owner and u.login_session = session_key and u.token_hash = supplied_hash;
      return 'true'::jsonb;
    end if;
    if not exists (select 1 from organizer_private.recovery_unlocks u
        where u.owner_id = owner and u.login_session = session_key and u.token_hash = supplied_hash and u.expires_at > now()) then
      raise exception 'Recovery is locked.' using errcode = '42501';
    end if;
    return organizer_private.organizer_recovery(action, payload - 'token');
  end if;

  token := encode(extensions.gen_random_bytes(32), 'hex');
  session_expires := now() + interval '15 minutes';
  delete from organizer_private.recovery_unlocks u where u.owner_id = owner and u.expires_at <= now();
  insert into organizer_private.recovery_unlocks (owner_id, login_session, token_hash, expires_at)
    values (owner, session_key, extensions.digest(token, 'sha256'), session_expires)
    on conflict (owner_id, login_session) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at;
  return jsonb_build_object('status', 'unlocked', 'token', token);
end;
$$;

revoke all on function public.organizer_recovery(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer_recovery(text, jsonb) to authenticated;
