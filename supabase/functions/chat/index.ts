import { accepts, database, reply } from '../_shared/server.ts';

Deno.serve(async (request) => {
  if (request.method !== 'POST') return reply({ error: 'Metodă indisponibilă.' }, 405);
  if (!accepts(request, 'ORGANIZER_CHAT_TOKEN')) return reply({ error: 'Acces interzis.' }, 401);

  const raw = await request.text();
  if (raw.length > 200_000) return reply({ error: 'Cerere prea mare.' }, 413);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply({ error: 'Cererea nu este validă.' }, 400);
  }
  const startupActions = new Map([
    ['startup_save', 'save'], ['startup_list', 'list'], ['startup_get', 'get'],
  ]);
  const startup = startupActions.get(body?.action);
  const focus = body?.action === 'focus_create_activity';
  if (!focus && !startup && !['domains', 'search', 'get', 'save'].includes(body?.action)) {
    return reply({ error: 'Operațiune necunoscută.' }, 400);
  }
  const { data, error } = await database().rpc(focus ? 'organizer_focus' : startup ? 'organizer_startups' : 'organizer', {
    action: focus ? 'create_activity' : startup ?? body.action, payload: body.payload ?? {},
  });
  if (error) return reply({ error: error.code === '42501'
    ? 'Conectează mai întâi contul Google autorizat în aplicație.'
    : (startup || focus) && error.code === 'P0001' ? error.message : 'Organizatorul nu a putut procesa cererea.' }, error.code === '42501' ? 403 : 400);
  return reply({ data });
});
