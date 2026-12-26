import { createClient } from '@supabase/supabase-js';
import type { Draft, Entry, Goal, HealthReport, Snapshot } from './model';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const client = url && key ? createClient(url, key, { auth: { flowType: 'pkce' } }) : null;

const databaseMessages = new Map([
  ['Lipsește identificatorul cererii.', 'The request ID is missing.'],
  ['Identificatorul cererii este deja folosit.', 'This request ID has already been used.'],
  ['Intrarea nu există.', 'This entry no longer exists.'],
  ['Ora de start trebuie să includă fusul orar.', 'The start time must include a time zone.'],
  ['Rezoluția sau bifa inițială trebuie să rămână în domeniul ei.', 'This built-in resolution or check-in must stay in its original area.'],
  ['Trimite o listă de intrări.', 'Provide a list of entries.'],
  ['Trimite între 1 și 20 de intrări.', 'Provide between 1 and 20 entries.'],
  ['Verifică titlul, domeniul și câmpurile obligatorii pentru acest tip de intrare.', 'Check the title, area and required fields for this entry type.'],
  ['Rezoluție necunoscută.', 'Unknown resolution.'],
  ['Valoarea bifei este obligatorie.', 'A value is required for this check-in.'],
  ['Operațiune necunoscută.', 'Unknown action.'],
]);

async function call<T>(action: string, payload: object = {}): Promise<T> {
  if (!client) throw new Error('Supabase connection is not configured.');
  const { data, error } = await client.rpc('organizer', { action, payload });
  if (error) {
    if (error.code === '42501') throw new Error('This Google account does not have access.');
    if (error.code === '23505') throw new Error('An area with this name already exists.');
    const message = error.code === 'P0001' ? databaseMessages.get(error.message) : undefined;
    throw new Error(message ?? 'Could not reach the organizer. Try again.');
  }
  return data;
}

export type StartupSummary = { id: string; title: string; summary: string; created_at: string; document_count: number };
export type StartupIdea = Omit<StartupSummary, 'document_count'> & {
  documents: { title: string; body?: string; url?: string }[];
};

async function readStartups<T>(action: 'list' | 'get', payload = {}) {
  if (!client) throw new Error('Supabase connection is not configured.');
  const { data, error } = await client.rpc('organizer_startups', { action, payload });
  if (error) throw new Error('Could not load startup ideas.');
  return data as T;
}

export const startupIdeas = () => readStartups<StartupSummary[]>('list');
export const startupIdea = (id: string) => readStartups<StartupIdea | null>('get', { id });

export const snapshot = () => call<Snapshot>('snapshot');
export const addDomain = (name: string) => call<{ id: string }>('domain_add', { name });
export const markGoal = (goal: Goal, updated: number) =>
  call('daily_goal', goal === 'gym' ? { goal, count: updated } : { goal, checked: updated > 0 });

async function googleHealth<T>(action: 'summary' | 'connect' | 'disconnect') {
  if (!client) throw new Error('Supabase connection is not configured.');
  const { data, error, response } = await client.functions.invoke<T>('google-health', { body: { action } });
  if (response?.status === 404 && action === 'summary') return { status: 'unconfigured' } as T;
  if (error || !data) throw new Error('Could not reach Google Health. Try again.');
  return data;
}

export const healthReport = () => googleHealth<HealthReport>('summary');
export const disconnectHealth = () => googleHealth<{ status: 'disconnected' }>('disconnect');
export async function connectHealth() {
  const { url } = await googleHealth<{ url: string }>('connect');
  const target = new URL(url);
  if (target.origin !== 'https://accounts.google.com') throw new Error('Google Health returned an unexpected authorization address.');
  location.assign(target);
}

export async function save(draft: Draft): Promise<Entry> {
  const [result] = await call<({ entry: Entry } | { error: string })[]>('save', { items: [draft] });
  if ('error' in result) throw new Error(databaseMessages.get(result.error) ?? 'Could not save this entry. Check the fields and try again.');
  return result.entry;
}

export async function login() {
  if (!client) return;
  const redirect = new URL('.', window.location.href);
  if (location.hash) sessionStorage.setItem('organizer-return', location.hash);
  const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirect.href } });
  if (error) throw new Error('Could not sign in with Google. Try again.');
}

export const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY || '';
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function setPush(enabled: boolean) {
  if (!client || !pushSupported() || !vapidKey) throw new Error('Notifications are unavailable on this device.');
  const permission = enabled ? await Notification.requestPermission() : Notification.permission;
  if (enabled && permission !== 'granted') throw new Error('Allow notifications in your device settings.');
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
  if (error || data !== true) throw new Error('Could not update notifications. Try again.');
  if (!enabled) await subscription.unsubscribe();
  localStorage.setItem('organizer-push', String(enabled));
}
