-- Keep the existing owner for the private ChatGPT service connection.
-- Each invited Google account gets a separate space using its verified user ID.
create table organizer_private.invitations (
  email text primary key check (email = lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+$'),
  welcomed_at timestamptz
);
alter table organizer_private.invitations enable row level security;
revoke all on organizer_private.invitations from public, anon, authenticated, service_role;

create function organizer_private.invited_email(email text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from organizer_private.settings s where s.owner_email = $1)
      or exists (select 1 from organizer_private.invitations i where i.email = $1)
$$;

create function organizer_private.authorized_google_account(account uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    join auth.identities i on i.user_id = u.id and i.provider = 'google'
    where u.id = account and u.email_confirmed_at is not null
      and i.identity_data->>'email_verified' = 'true'
      and lower(i.identity_data->>'email') = lower(u.email)
      and organizer_private.invited_email(lower(u.email))
  )
$$;

revoke all on function organizer_private.invited_email(text),
  organizer_private.authorized_google_account(uuid) from public, anon, authenticated, service_role;
grant execute on function organizer_private.authorized_google_account(uuid) to service_role;

-- Called by browser entry points, and by the existing ChatGPT service RPCs.
create or replace function organizer_private.google_owner() returns uuid
language sql stable security definer set search_path = '' as $$
  select case auth.role()
    when 'authenticated' then
      case when organizer_private.authorized_google_account(auth.uid()) then auth.uid() end
    when 'service_role' then (
      select u.id from auth.users u
      join organizer_private.settings s on s.owner_email = lower(u.email)
      where organizer_private.authorized_google_account(u.id)
      order by u.id limit 1
    )
  end
$$;

create or replace function public.organizer_before_user_created(event jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when event#>>'{user,app_metadata,provider}' = 'google'
    and event#>>'{user,user_metadata,email_verified}' = 'true'
    and organizer_private.invited_email(lower(event#>>'{user,email}'))
  then '{}'::jsonb
  else '{"error":{"http_code":403,"message":"Acest cont Google nu are acces."}}'::jsonb end
$$;

create or replace function public.organizer_access_token(event jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when organizer_private.authorized_google_account((event->>'user_id')::uuid)
    then jsonb_build_object('claims', event->'claims')
    else '{"error":{"http_code":403,"message":"Acest cont Google nu are acces."}}'::jsonb end
$$;

create function public.organizer_onboarding(complete boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare account uuid := organizer_private.google_owner();
begin
  if auth.role() is distinct from 'authenticated' or account is null then
    raise exception 'Sign in with an invited Google account.' using errcode = '42501';
  end if;
  if complete then
    update organizer_private.invitations i set welcomed_at = clock_timestamp()
      from auth.users u where u.id = account and lower(u.email) = i.email and i.welcomed_at is null;
    return false;
  end if;
  return exists (
    select 1 from organizer_private.invitations i join auth.users u on lower(u.email) = i.email
    where u.id = account and i.welcomed_at is null
  );
end;
$$;
revoke all on function public.organizer_onboarding(boolean) from public, anon, authenticated, service_role;
grant execute on function public.organizer_onboarding(boolean) to authenticated;

-- Google Health receives an explicit account from its session-bound OAuth flow.
create or replace function public.organizer_google_health_connection(
  account uuid, operation text, credential text default null, previous text default null
) returns text
language plpgsql security invoker set search_path = '' as $$
declare stored text;
begin
  if not organizer_private.authorized_google_account(account) then
    raise exception 'Organizer owner required.' using errcode = '42501';
  end if;

  case operation
    when 'get' then
      select sealed_credential into stored from organizer_private.google_health_connections where owner_id = account;
    when 'put' then
      if previous is null then
        insert into organizer_private.google_health_connections (owner_id, sealed_credential)
        values (account, credential)
        on conflict (owner_id) do update set sealed_credential = excluded.sealed_credential
        returning sealed_credential into stored;
      else
        update organizer_private.google_health_connections set sealed_credential = credential
        where owner_id = account and sealed_credential = previous returning sealed_credential into stored;
      end if;
    when 'delete' then
      delete from organizer_private.google_health_connections
      where owner_id = account and sealed_credential = previous;
    else raise exception 'Unknown connection operation.';
  end case;
  return stored;
end;
$$;

-- Cron delivers each reminder exclusively to devices registered by its owner.
create or replace function organizer_private.due_deliveries() returns table (
  owner_id uuid, entry_id uuid, subscription_id uuid, revision integer
) language sql stable set search_path = '' as $$
  select e.owner_id, e.id, s.id, e.reminder_revision
  from organizer_private.entries e
  join organizer_private.subscriptions s on s.owner_id = e.owner_id
  left join organizer_private.deliveries d on d.entry_id = e.id and d.subscription_id = s.id
    and d.revision = e.reminder_revision
  where organizer_private.authorized_google_account(e.owner_id)
    and e.reminder_at <= now() and e.starts_at + interval '1 minute' > now()
    and (d.entry_id is null or (not d.finished and d.attempt < 5 and d.retry_at <= now()))
$$;

create or replace function public.organizer_reminder_target(entry uuid, device uuid, version integer, lease integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at,
    'endpoint', s.endpoint, 'keys', jsonb_build_object('p256dh', s.p256dh, 'auth', s.auth_key))
  from organizer_private.deliveries d
  join organizer_private.entries e on e.id = d.entry_id and e.owner_id = d.owner_id
  join organizer_private.subscriptions s on s.id = d.subscription_id and s.owner_id = d.owner_id
  where organizer_private.authorized_google_account(d.owner_id) and d.entry_id = entry and d.subscription_id = device
    and d.revision = version and d.attempt = lease and not d.finished
    and e.reminder_revision = version and e.reminder_at <= now() and e.starts_at + interval '1 minute' > now()
$$;
