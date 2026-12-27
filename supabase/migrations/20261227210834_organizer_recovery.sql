create table organizer_private.recovery_habits (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 100 and name ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  primary key (owner_id, id)
);

create unique index recovery_habits_name on organizer_private.recovery_habits(owner_id, lower(name));

create table organizer_private.recovery_checkins (
  owner_id uuid not null,
  habit_id uuid not null,
  day date not null,
  gave_in boolean not null,
  primary key (owner_id, habit_id, day),
  foreign key (owner_id, habit_id) references organizer_private.recovery_habits(owner_id, id) on delete cascade
);

alter table organizer_private.recovery_habits enable row level security;
alter table organizer_private.recovery_checkins enable row level security;
revoke all on organizer_private.recovery_habits, organizer_private.recovery_checkins
  from public, anon, authenticated, service_role;

create function public.organizer_recovery(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := organizer_private.google_owner();
  today_date date := (now() at time zone 'Europe/Bucharest')::date;
  viewed_day date := today_date;
  habit uuid;
  habit_name text;
begin
  if owner is null or auth.role() is distinct from 'authenticated' or auth.uid() is distinct from owner then
    raise exception 'Owner access is required.' using errcode = '42501';
  end if;

  if action in ('list', 'checkin') then
    if coalesce(payload->>'day', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Choose a valid date.';
    end if;
    viewed_day := (payload->>'day')::date;
    if viewed_day < date '1900-01-01' or viewed_day > today_date then
      raise exception 'Choose today or an earlier date.';
    end if;
  end if;

  case action
    when 'list' then
      return coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', h.id, 'name', h.name,
          'days', coalesce((
            select jsonb_object_agg(c.day::text, c.gave_in)
            from organizer_private.recovery_checkins c
            where c.owner_id = owner and c.habit_id = h.id and c.day between viewed_day - 6 and viewed_day
          ), '{}'::jsonb)
        ) order by h.created_at, h.id)
        from organizer_private.recovery_habits h where h.owner_id = owner
      ), '[]'::jsonb);
    when 'add' then
      habit_name := btrim(payload->>'name');
      if jsonb_typeof(payload->'name') is distinct from 'string'
        or coalesce(char_length(habit_name), 0) not between 1 and 100 or habit_name !~ '[^[:space:]]' then
        raise exception 'Enter a habit name between 1 and 100 characters.';
      end if;
      habit := (payload->>'id')::uuid;
      if habit is null then raise exception 'A habit ID is required.'; end if;
      insert into organizer_private.recovery_habits (owner_id, id, name) values (owner, habit, habit_name)
        on conflict (owner_id, id) do nothing;
      if not exists (select 1 from organizer_private.recovery_habits where owner_id = owner and id = habit and name = habit_name) then
        raise exception 'That habit ID is already in use.';
      end if;
      return jsonb_build_object('id', habit, 'name', habit_name, 'days', '{}'::jsonb);
    when 'checkin' then
      habit := (payload->>'id')::uuid;
      if not exists (select 1 from organizer_private.recovery_habits where owner_id = owner and id = habit) then
        raise exception 'This habit could not be found.';
      end if;
      if payload->'gave_in' = 'null'::jsonb then
        delete from organizer_private.recovery_checkins where owner_id = owner and habit_id = habit and day = viewed_day;
      elsif jsonb_typeof(payload->'gave_in') = 'boolean' then
        insert into organizer_private.recovery_checkins (owner_id, habit_id, day, gave_in)
          values (owner, habit, viewed_day, (payload->>'gave_in')::boolean)
          on conflict (owner_id, habit_id, day) do update set gave_in = excluded.gave_in;
      else
        raise exception 'Choose a check-in response.';
      end if;
      return 'true'::jsonb;
    else raise exception 'Unknown recovery action.';
  end case;
end;
$$;

revoke all on function public.organizer_recovery(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer_recovery(text, jsonb) to authenticated;
