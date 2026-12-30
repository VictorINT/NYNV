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
  ...[
    'Finish all prerequisites before completing this task.',
    'Reopen the completed dependent tasks first.',
    'That dependency would create a cycle.',
    'A linked task must stay a task.',
    'One of the prerequisite tasks could not be found.',
    'The parent task could not be found.',
    'Choose at most 100 prerequisites.',
  ].map((message): [string, string] => [message, message]),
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

export async function organizerOnboarding(complete = false): Promise<boolean> {
  if (!client) throw new Error('Supabase connection is not configured.');
  const { data, error } = await client.rpc('organizer_onboarding', { complete });
  if (error || typeof data !== 'boolean') throw new Error('Could not update getting started. Try again.');
  return data;
}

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
const pushWorkerUrl = () => new URL('./sw.js', location.href);
export const pushSupported = () => isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function preparePush() {
  const script = pushWorkerUrl();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const registration = await Promise.race([
      navigator.serviceWorker.register(script).then((registered) => registered.active ? registered : navigator.serviceWorker.ready),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Push preparation timed out.')), 8000);
      }),
    ]);
    if (registration.active?.scriptURL !== script.href) throw new Error('Unexpected push worker.');
    return registration;
  } catch {
    throw new Error('Could not prepare notifications. Reload this page and try again.');
  } finally { clearTimeout(timer); }
}

export async function setPush(enabled: boolean, prepared?: ServiceWorkerRegistration) {
  if (!client || !pushSupported() || !vapidKey) throw new Error('Notifications are unavailable on this device.');
  if (enabled) {
    const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    if (permission !== 'granted') throw new Error('Allow notifications for this site in your browser settings.');
  }
  const registration = prepared ?? (enabled ? await preparePush() :
    await navigator.serviceWorker.getRegistration(pushWorkerUrl()));
  let subscription = await registration?.pushManager.getSubscription();
  if (enabled && !subscription) {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = Uint8Array.from(atob(vapidKey.replace(/-/g, '+').replace(/_/g, '/')
        .padEnd(Math.ceil(vapidKey.length / 4) * 4, '=')), (character) => character.charCodeAt(0));
      if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('Invalid push key.');
    } catch { throw new Error('Notifications are missing a valid server key.'); }
    try {
      subscription = await registration!.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    } catch (problem) {
      if (problem instanceof DOMException && problem.name === 'NotAllowedError') {
        throw new Error('Allow notifications for this site in your browser settings.');
      }
      const brave = 'brave' in navigator;
      throw new Error(brave
        ? 'Brave could not register with its push service. In Settings → Privacy and security, turn on “Use Google services for push messaging”, restart Brave and try again.'
        : 'Your browser could not register with its push service. Check the browser’s notification settings and network connection, then try again.');
    }
  }
  if (subscription) {
    const { data, error } = await client.rpc('organizer_subscription', { subscription: subscription.toJSON(), enabled });
    if (error || data !== true) throw new Error('The organizer could not save your notification settings. Try again.');
    if (!enabled) await subscription.unsubscribe();
  }
  localStorage.setItem('organizer-push', String(enabled));
}

export type RecoveryHabit = { id: string; name: string; days: Partial<Record<string, boolean>> };

export class RecoveryLocked extends Error {}

async function recovery<T>(action: string, payload: object = {}) {
  if (!client) throw new Error('Supabase connection is not configured.');
  const { data, error } = await client.rpc('organizer_recovery', { action, payload });
  if (error?.code === '42501') throw new RecoveryLocked('Recovery is locked.');
  if (error?.code === '23505') throw new Error('You already track a habit with that name.');
  if (error) throw new Error(action === 'list' ? 'Could not load check-ins.' : 'Could not complete the request. Try again.');
  return data as T;
}

type UnlockResult = { status: 'unlocked'; token: string } |
  { status: 'configured' | 'setup' | 'invalid' | 'rate_limited' | 'weak' };

export const recoveryStatus = () => recovery<{ configured: boolean }>('status');
export const unlockRecovery = (password: string, setup: boolean) => recovery<UnlockResult>(setup ? 'setup' : 'unlock', { password });
export const lockRecovery = (token: string) => recovery<boolean>('lock', { token });
export const recoveryHabits = (token: string, day: string) => recovery<RecoveryHabit[]>('list', { token, day });
export const addRecoveryHabit = (token: string, id: string, name: string) => recovery<RecoveryHabit>('add', { token, id, name });
export const saveRecoveryCheckIn = (token: string, id: string, day: string, gaveIn: boolean | null) =>
  recovery<boolean>('checkin', { token, id, day, gave_in: gaveIn });

export type JournalEntry = { id: string; day: string; title: string; body: string; updated_at: string };
export const journalPageSize = 10;

async function journal<T>(action: 'list' | 'save' | 'delete', payload: object, token?: string) {
  if (!client) throw new Error('Supabase connection is not configured.');
  const { data, error } = token
    ? await client.rpc('organizer_recovery', { action: `journal_${action}`, payload: { ...payload, token } })
    : await client.rpc('organizer_journal', { action, payload });
  if (token && error?.code === '42501') throw new RecoveryLocked('The private journal is locked.');
  if (error?.code === 'P0001' && error.message === 'This entry changed. Reload the journal and try again.') {
    throw new Error(error.message);
  }
  if (error) throw new Error('Could not complete the journal request. Try again.');
  return data as T;
}

export const journalEntries = (page: number, token?: string) =>
  journal<JournalEntry[]>('list', { offset: page * journalPageSize }, token);
export const saveJournalEntry = (draft: Omit<JournalEntry, 'updated_at'> & { updated_at?: string }, token?: string) =>
  journal<JournalEntry>('save', draft, token);
export const deleteJournalEntry = ({ id, updated_at }: JournalEntry, token?: string) =>
  journal<boolean>('delete', { id, updated_at }, token);

export type TaskPostponement = {
  task_id: string; title?: string; previous_day: string; next_day: string | null;
  reason: string | null; changed_at: string;
};
type WeeklyReport = { postponed: TaskPostponement[]; priorities: string[] };

async function review<T>(action: string, payload: object) {
  if (!client) throw new Error('Supabase connection is not configured.');
  const { data, error } = await client.rpc('organizer_review', { action, payload });
  if (error) throw new Error('Could not update the review. Try again.');
  return data as T;
}

export const weeklyReview = (week: string) => review<WeeklyReport>('read', { week });
export const saveWeeklyPriorities = (week: string, taskIds: string[]) =>
  review<string[]>('save_priorities', { week, task_ids: taskIds });
export const taskPostponements = (taskId: string) => review<TaskPostponement[]>('history', { task_id: taskId });
