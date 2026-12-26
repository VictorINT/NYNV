create table organizer_private.startup_ideas (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  title text not null,
  summary text not null,
  documents jsonb not null,
  created_at timestamptz not null default now(),
  primary key (owner_id, id)
);

alter table organizer_private.startup_ideas enable row level security;
revoke all on organizer_private.startup_ideas from public, anon, authenticated;

-- The existing access check resolves the verified Google owner for both callers.
create function public.organizer_startups(action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
  idea_id uuid;
  idea_title text;
  idea_summary text;
  docs jsonb;
  doc jsonb;
  saved organizer_private.startup_ideas;
begin
  perform public.organizer('access');
  owner := organizer_private.google_owner();

  if action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'title', i.title, 'summary', i.summary, 'created_at', i.created_at,
        'document_count', jsonb_array_length(i.documents)
      ) order by i.created_at desc, i.id)
      from organizer_private.startup_ideas i where i.owner_id = owner
    ), '[]'::jsonb);
  elsif action = 'get' then
    if coalesce(payload->>'id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      return null;
    end if;
    select * into saved from organizer_private.startup_ideas where owner_id = owner and id = (payload->>'id')::uuid;
    return case when found then to_jsonb(saved) - 'owner_id' end;
  elsif action is distinct from 'save' then
    raise exception 'Unknown startup action.';
  end if;

  idea_title := btrim(payload->>'title');
  idea_summary := btrim(payload->>'summary');
  docs := payload->'documents';
  if coalesce(payload->>'request_id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or jsonb_typeof(payload->'title') is distinct from 'string'
    or jsonb_typeof(payload->'summary') is distinct from 'string'
    or coalesce(char_length(idea_title), 0) not between 1 and 200
    or coalesce(char_length(idea_summary), 0) not between 1 and 2000
    or jsonb_typeof(docs) is distinct from 'array' then
    raise exception 'Provide a title, summary and a list of documents.';
  end if;
  if jsonb_array_length(docs) > 10 or octet_length(docs::text) > 170000 then
    raise exception 'Too many documents or document text exceeds the size limit.';
  end if;

  for doc in select value from jsonb_array_elements(docs) loop
    if jsonb_typeof(doc) is distinct from 'object' then
      raise exception 'Each document needs a title and text or an HTTPS link.';
    end if;
    if doc - array['title', 'body', 'url'] <> '{}'::jsonb
      or jsonb_typeof(doc->'title') is distinct from 'string'
      or coalesce(char_length(btrim(doc->>'title')), 0) not between 1 and 200
      or (doc ? 'body' and (jsonb_typeof(doc->'body') is distinct from 'string'
        or char_length(btrim(doc->>'body')) not between 1 and 16000
        or (doc->>'body') !~ '[^[:space:]]'))
      or (doc ? 'url' and (jsonb_typeof(doc->'url') is distinct from 'string'
        or char_length(doc->>'url') > 2000 or (doc->>'url') !~ '^https://[^[:space:]/?#]+[^[:space:]]*$'))
      or not (doc ? 'body' or doc ? 'url') then
      raise exception 'Each document needs a title and text or an HTTPS link.';
    end if;
  end loop;

  idea_id := (payload->>'request_id')::uuid;
  insert into organizer_private.startup_ideas (owner_id, id, title, summary, documents)
    values (owner, idea_id, idea_title, idea_summary, docs)
    on conflict do nothing;
  select * into strict saved from organizer_private.startup_ideas where owner_id = owner and id = idea_id;
  if saved.title <> idea_title or saved.summary <> idea_summary or saved.documents <> docs then
    raise exception 'This request ID already belongs to different content.';
  end if;
  return jsonb_build_object('id', saved.id, 'title', saved.title, 'document_count', jsonb_array_length(saved.documents));
end;
$$;

revoke all on function public.organizer_startups(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.organizer_startups(text, jsonb) to authenticated, service_role;
