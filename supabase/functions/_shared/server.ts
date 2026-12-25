import { createClient } from 'npm:@supabase/supabase-js@2.89.0';
import { timingSafeEqual } from 'node:crypto';

export function accepts(request: Request, variable: string): boolean {
  const secret = Deno.env.get(variable);
  if (!secret || secret.length < 32) return false;
  const encoder = new TextEncoder();
  const expected = encoder.encode(`Bearer ${secret}`);
  const actual = encoder.encode(request.headers.get('authorization') ?? '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function database() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}
