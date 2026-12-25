create table organizer_private.subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_key text not null,
  unique (owner_id, id)
);
create table organizer_private.deliveries (
  owner_id uuid not null references auth.users(id) on delete cascade,
  entry_id uuid not null references organizer_private.entries(id) on delete cascade,
  subscription_id uuid not null,
  revision integer not null,
  attempt integer not null default 0,
  retry_at timestamptz not null default now(),
  finished boolean not null default false,
  primary key (entry_id, subscription_id, revision),
  foreign key (owner_id, subscription_id) references organizer_private.subscriptions(owner_id, id) on delete cascade
);
alter table organizer_private.subscriptions enable row level security;
alter table organizer_private.deliveries enable row level security;

create function public.organizer_subscription(subscription jsonb, enabled boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := organizer_private.google_owner();
  target text := subscription->>'endpoint';
begin
  if owner is null or auth.uid() is distinct from owner then
    raise exception 'Acces interzis.' using errcode = '42501';
  end if;
  if enabled then
    if target is null or char_length(target) > 2500 or target !~
        '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[^[:space:]#]+$'
      or coalesce(subscription#>>'{keys,p256dh}', '') !~ '^[A-Za-z0-9_-]{87}=?$'
      or coalesce(subscription#>>'{keys,auth}', '') !~ '^[A-Za-z0-9_-]{22}={0,2}$' then
      raise exception 'Abonamentul pentru notificări nu este valid.';
    end if;
    insert into organizer_private.subscriptions(owner_id, endpoint, p256dh, auth_key)
      values (owner, target, subscription#>>'{keys,p256dh}', subscription#>>'{keys,auth}')
      on conflict (endpoint) do update set p256dh = excluded.p256dh, auth_key = excluded.auth_key
      where subscriptions.owner_id = owner;
    return found;
  end if;
  delete from organizer_private.subscriptions where owner_id = owner and endpoint = target;
  return true;
end
$$;
revoke all on function public.organizer_subscription(jsonb, boolean) from public, anon, service_role;
grant execute on function public.organizer_subscription(jsonb, boolean) to authenticated;

create function organizer_private.due_deliveries() returns table (
  owner_id uuid, entry_id uuid, subscription_id uuid, revision integer
) language sql stable set search_path = '' as $$
  select e.owner_id, e.id, s.id, e.reminder_revision
  from organizer_private.entries e
  join organizer_private.subscriptions s on s.owner_id = e.owner_id
  left join organizer_private.deliveries d on d.entry_id = e.id and d.subscription_id = s.id
    and d.revision = e.reminder_revision
  where e.owner_id = organizer_private.google_owner()
    and e.reminder_at <= now() and e.starts_at + interval '1 minute' > now()
    and (d.entry_id is null or (not d.finished and d.attempt < 5 and d.retry_at <= now()))
$$;

create function public.organizer_claim_reminders() returns setof organizer_private.deliveries
language plpgsql security definer set search_path = '' as $$
begin
  -- Cron can retry a request while the previous invocation is still running.
  perform 1 from organizer_private.settings where singleton for update;
  insert into organizer_private.deliveries(owner_id, entry_id, subscription_id, revision)
    select owner_id, entry_id, subscription_id, revision from organizer_private.due_deliveries()
    on conflict do nothing;
  return query with batch as (
    select entry_id, subscription_id, revision from organizer_private.due_deliveries()
    order by entry_id, subscription_id limit 40
  )
  update organizer_private.deliveries d
    set attempt = d.attempt + 1, retry_at = now() + interval '2 minutes'
    from batch b
    where (d.entry_id, d.subscription_id, d.revision) = (b.entry_id, b.subscription_id, b.revision)
    returning d.*;
end
$$;

create function public.organizer_reminder_target(entry uuid, device uuid, version integer, lease integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at,
    'endpoint', s.endpoint, 'keys', jsonb_build_object('p256dh', s.p256dh, 'auth', s.auth_key))
  from organizer_private.deliveries d
  join organizer_private.entries e on e.id = d.entry_id and e.owner_id = d.owner_id
  join organizer_private.subscriptions s on s.id = d.subscription_id and s.owner_id = d.owner_id
  where d.owner_id = organizer_private.google_owner() and d.entry_id = entry and d.subscription_id = device
    and d.revision = version and d.attempt = lease and not d.finished
    and e.reminder_revision = version and e.reminder_at <= now() and e.starts_at + interval '1 minute' > now()
$$;

create function public.organizer_finish_reminder(entry uuid, device uuid, version integer, lease integer, outcome text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if outcome = 'expired' then
    delete from organizer_private.subscriptions s using organizer_private.deliveries d
      where s.id = device and d.subscription_id = s.id and d.entry_id = entry
        and d.revision = version and d.attempt = lease and not d.finished;
  elsif outcome in ('sent','failed') then
    update organizer_private.deliveries set finished = true
      where entry_id = entry and subscription_id = device and revision = version and attempt = lease;
  end if;
end
$$;
revoke all on function public.organizer_claim_reminders() from public, anon, authenticated;
revoke all on function public.organizer_reminder_target(uuid,uuid,integer,integer) from public, anon, authenticated;
revoke all on function public.organizer_finish_reminder(uuid,uuid,integer,integer,text) from public, anon, authenticated;
grant execute on function public.organizer_claim_reminders() to service_role;
grant execute on function public.organizer_reminder_target(uuid,uuid,integer,integer) to service_role;
grant execute on function public.organizer_finish_reminder(uuid,uuid,integer,integer,text) to service_role;
