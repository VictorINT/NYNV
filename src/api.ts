import { createClient } from '@supabase/supabase-js';
import type { Draft, Entry, Goal, Snapshot } from './model';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const client = url && key ? createClient(url, key, { auth: { flowType: 'pkce' } }) : null;

async function call<T>(action: string, payload: object = {}): Promise<T> {
  if (!client) throw new Error('Aplicația trebuie conectată la Supabase.');
  const { data, error } = await client.rpc('organizer', { action, payload });
  if (error) {
    if (error.code === '42501') throw new Error('Acest cont Google nu are acces.');
    if (error.code === '23505') throw new Error('Există deja un domeniu cu acest nume.');
    throw new Error(error.code === 'P0001' ? error.message : 'Nu am putut comunica cu organizatorul.');
  }
  return data;
}

export const snapshot = () => call<Snapshot>('snapshot');
export const addDomain = (name: string) => call<{ id: string }>('domain_add', { name });
export const markGoal = (goal: Goal, updated: number) =>
  call('daily_goal', goal === 'gym' ? { goal, count: updated } : { goal, checked: updated > 0 });

export async function save(draft: Draft): Promise<Entry> {
  const [result] = await call<({ entry: Entry } | { error: string })[]>('save', { items: [draft] });
  if ('error' in result) throw new Error(result.error);
  return result.entry;
}

export async function login() {
  if (!client) return;
  const redirect = new URL('.', window.location.href);
  if (location.hash) sessionStorage.setItem('organizer-return', location.hash);
  const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirect.href } });
  if (error) throw new Error('Conectarea cu Google nu a reușit.');
}

export const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY || '';
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function setPush(enabled: boolean) {
  if (!client || !pushSupported() || !vapidKey) throw new Error('Notificările nu sunt disponibile pe acest dispozitiv.');
  const permission = enabled ? await Notification.requestPermission() : Notification.permission;
  if (enabled && permission !== 'granted') throw new Error('Permite notificările din configurările dispozitivului.');
  const registration = await navigator.serviceWorker.register('./sw.js');
  const active = await navigator.serviceWorker.ready;
  let subscription = await active.pushManager.getSubscription();
  if (enabled && !subscription) {
    const bytes = Uint8Array.from(atob(vapidKey.replace(/-/g, '+').replace(/_/g, '/')
      .padEnd(Math.ceil(vapidKey.length / 4) * 4, '=')), (character) => character.charCodeAt(0));
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  }
  if (!subscription) return;
  const { data, error } = await client.rpc('organizer_subscription', { subscription: subscription.toJSON(), enabled });
  if (error || data !== true) throw new Error('Nu am putut actualiza notificările. Încearcă din nou.');
  if (!enabled) await subscription.unsubscribe();
  localStorage.setItem('organizer-push', String(enabled));
}
