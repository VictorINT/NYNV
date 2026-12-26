import { createClient } from 'npm:@supabase/supabase-js@2.89.0';
import { database } from '../_shared/server.ts';
import { scopes, summary, type Permissions } from './google.ts';

const googleClientId = Deno.env.get('GOOGLE_HEALTH_CLIENT_ID');
const googleClientSecret = Deno.env.get('GOOGLE_HEALTH_CLIENT_SECRET');
const encryptionKey = Deno.env.get('GOOGLE_HEALTH_ENCRYPTION_KEY');
const app = Deno.env.get('ORGANIZER_APP_URL');
const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const callback = new URL('/functions/v1/google-health', supabaseUrl).href;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const key = encryptionKey && /^[a-f0-9]{64}$/i.test(encryptionKey)
  ? crypto.subtle.importKey('raw', new Uint8Array(encryptionKey.match(/../g)!.map((part) => parseInt(part, 16))),
    'AES-GCM', false, ['encrypt', 'decrypt'])
  : null;

type State = { owner: string; email: string; verifier: string; expires: number };
type Credential = { refresh: string; permissions: Permissions };
type Tokens = { access_token?: string; refresh_token?: string; scope?: string; error?: string };

function grantedPermissions(scope: string) {
  const granted = new Set(scope.split(/\s+/));
  return { activity: granted.has(scopes.activity), sleep: granted.has(scopes.sleep), resting: granted.has(scopes.resting) };
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode64url(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (letter) => letter.charCodeAt(0));
}

async function seal(value: State | Credential, purpose: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const result = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) },
    (await key)!, encoder.encode(JSON.stringify(value)));
  return base64url(iv) + '.' + base64url(new Uint8Array(result));
}

async function open<T>(sealed: string, purpose: string): Promise<T> {
  const [iv, value] = sealed.split('.');
  const plain = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: decode64url(iv), additionalData: encoder.encode(purpose),
  }, (await key)!, decode64url(value));
  return JSON.parse(decoder.decode(plain));
}

function headers() {
  return {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Access-Control-Allow-Origin': app ? new URL(app).origin : '',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    Vary: 'Origin',
  };
}

function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: headers() });
}

function returnToHealth(result: 'connected' | 'denied' | 'account' | 'failed') {
  const location = new URL(app!);
  location.searchParams.set('health', result);
  location.hash = 'domenii/health';
  return new Response(null, { status: 303, headers: { ...headers(), Location: location.href } });
}

async function authorizedOwner(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return null;
  const client = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: 'Bearer ' + token } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: { user }, error } = await client.auth.getUser(token);
  if (error || !user?.email || !user.email_confirmed_at) return null;
  const { error: unauthorized } = await client.rpc('organizer', { action: 'access' });
  return unauthorized ? null : { owner: user.id, email: user.email.trim().toLowerCase() };
}

async function connection(account: string, operation: 'get' | 'put' | 'delete', credential?: string, previous?: string) {
  const { data, error } = await database().rpc('organizer_google_health_connection', {
    account, operation, credential, previous,
  });
  if (error) throw new Error('Google Health connection is unavailable');
  return typeof data === 'string' ? data : null;
}

async function exchange(parameters: Record<string, string>) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: googleClientId!, client_secret: googleClientSecret!, ...parameters }),
    signal: AbortSignal.timeout(8000),
  });
  const result: Tokens = await response.json();
  if (!response.ok && result.error !== 'invalid_grant') throw new Error('Google authorization failed');
  return result;
}

async function start(owner: string, email: string) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
  const state = await seal({ owner, email, verifier, expires: Date.now() + 10 * 60_000 }, 'oauth');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: googleClientId!,
    redirect_uri: callback,
    response_type: 'code',
    scope: ['openid', 'email', ...Object.values(scopes)].join(' '),
    access_type: 'offline',
    prompt: 'consent',
    login_hint: email,
    state,
    code_challenge_method: 'S256',
    code_challenge: base64url(new Uint8Array(challenge)),
  }).toString();
  return reply({ url: url.href });
}

async function complete(url: URL) {
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!state || state.length > 2000) return returnToHealth('failed');

  try {
    const { owner, email, verifier, expires } = await open<State>(state, 'oauth');
    if (Date.now() > expires) return returnToHealth('failed');
    if (url.searchParams.get('error') === 'access_denied') return returnToHealth('denied');
    if (!code) return returnToHealth('failed');

    const tokens = await exchange({
      code, redirect_uri: callback, code_verifier: verifier, grant_type: 'authorization_code',
    });
    if (!tokens.access_token || !tokens.refresh_token) return returnToHealth('failed');
    const permissions = grantedPermissions(tokens.scope ?? '');
    if (!Object.values(permissions).some(Boolean)) return returnToHealth('denied');
    const google = { headers: { Authorization: 'Bearer ' + tokens.access_token }, signal: AbortSignal.timeout(8000) };
    const [profile, health] = await Promise.all([
      fetch('https://openidconnect.googleapis.com/v1/userinfo', google),
      fetch('https://health.googleapis.com/v4/users/me/identity', google),
    ]);
    if (!profile.ok || !health.ok) return returnToHealth(health.status === 400 ? 'account' : 'failed');
    const identity = await profile.json();
    if (identity.email_verified !== true || identity.email?.trim().toLowerCase() !== email) return returnToHealth('account');

    await connection(owner, 'put', await seal({ refresh: tokens.refresh_token, permissions }, owner));
    return returnToHealth('connected');
  } catch {
    return returnToHealth('failed');
  }
}

async function readSummary(owner: string, sealed: string) {
  const credential = await open<Credential>(sealed, owner);
  const tokens = await exchange({ refresh_token: credential.refresh, grant_type: 'refresh_token' });
  if (tokens.error === 'invalid_grant') {
    // Keep the expired connection so the UI can distinguish it from a first connection.
    return reply({ status: 'expired' });
  }
  if (!tokens.access_token) throw new Error('No Google Health access token');
  const permissions = tokens.scope === undefined ? credential.permissions : grantedPermissions(tokens.scope);
  const refresh = tokens.refresh_token ?? credential.refresh;
  const permissionsChanged = Object.keys(scopes).some((name) => {
    const scope = name as keyof Permissions;
    return permissions[scope] !== credential.permissions[scope];
  });
  if (refresh !== credential.refresh || permissionsChanged) {
    await connection(owner, 'put', await seal({ refresh, permissions }, owner), sealed);
  }
  return Object.values(permissions).some(Boolean)
    ? reply(await summary(tokens.access_token, permissions)) : reply({ status: 'expired' });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: headers() });
  const configured = !!(app && googleClientId && googleClientSecret && key);
  if (request.method === 'GET') return configured ? complete(new URL(request.url)) : reply({ status: 'unconfigured' }, 503);
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  try {
    const owner = await authorizedOwner(request);
    if (!owner) return reply({ error: 'Organizer owner required' }, 403);
    const { action } = await request.json().catch(() => ({}));
    if (action !== 'connect' && action !== 'summary' && action !== 'disconnect') return reply({ error: 'Unknown action' }, 400);
    if (!configured) return reply({ status: 'unconfigured' }, action === 'summary' ? 200 : 503);
    if (action === 'connect') return await start(owner.owner, owner.email);

    const sealed = await connection(owner.owner, 'get');
    if (!sealed) return reply({ status: 'disconnected' });
    if (action === 'summary') return await readSummary(owner.owner, sealed);
    const { refresh } = await open<Credential>(sealed, owner.owner);
    const revoked = await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST', body: new URLSearchParams({ token: refresh }), signal: AbortSignal.timeout(8000),
    });
    if (!revoked.ok && revoked.status !== 400) return reply({ error: 'Could not revoke Google Health access' }, 502);
    await connection(owner.owner, 'delete', undefined, sealed);
    return reply({ status: 'disconnected' });
  } catch {
    return reply({ error: 'Google Health is unavailable' }, 502);
  }
});
