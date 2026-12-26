create table organizer_private.google_health_connections (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  sealed_credential text not null check (char_length(sealed_credential) between 1 and 32768)
);

alter table organizer_private.google_health_connections enable row level security;
revoke all on organizer_private.google_health_connections from public, anon, authenticated;
grant usage on schema organizer_private to service_role;
grant select, insert, update, delete on organizer_private.google_health_connections to service_role;

create function public.organizer_google_health_connection(
  account uuid, operation text, credential text default null, previous text default null
) returns text
language plpgsql security invoker set search_path = '' as $$
declare stored text;
begin
  if account is null or account is distinct from organizer_private.google_owner() then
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

revoke all on function public.organizer_google_health_connection(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.organizer_google_health_connection(uuid, text, text, text) to service_role;
