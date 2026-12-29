import { Temporal } from '@js-temporal/polyfill';

export const locale = 'en-GB';
export const zone = 'Europe/Bucharest';
export const kinds = {
  task: 'Task', event: 'Event', resolution: 'Resolution', checkin: 'Check-in',
  watch: 'Watchlist', inbox: 'Inbox',
};
export type Kind = keyof typeof kinds;
export const storyPoints = [1, 2, 3, 5, 8, 13, 21] as const;
export type TaskRelation = 'next' | 'subtask';
export type Goal = 'gym' | 'nutrition';
export type Domain = { id: string; name: string; key: string | null };
export type Entry = {
  id: string; kind: Kind; title: string; notes: string | null; original_text: string | null;
  domain_id: string | null; day: string | null; starts_at: string | null; source_url: string | null;
  reminder_minutes: number | null; reminder_at: string | null; tracking_key: string | null;
  task_points?: number | null; task_reason?: string | null; task_urgent?: boolean;
  task_completed_at?: string | null; postponement_count?: number;
  task_parent_id?: string | null; task_relation?: TaskRelation | null; depends_on?: string[];
  done: boolean; goal_key: Goal | null; value: number | null; created_at: string;
};
export type Snapshot = { domains: Domain[]; entries: Entry[] };
export type HealthDay = { date: string; steps: number | null; sleepMinutes: number | null; restingBpm: number | null; activities: number | null };
export type HealthReport = {
  status: 'connected'; days: HealthDay[];
  today?: Pick<HealthDay, 'date' | 'steps' | 'restingBpm'> & { lastNightSleepMinutes: number | null };
  permissions: { activity: boolean; sleep: boolean; resting: boolean };
} | { status: 'unconfigured' | 'disconnected' | 'expired' };
export type Draft = Partial<Pick<Entry, 'id' | 'title' | 'kind' | 'notes' | 'original_text' | 'domain_id' |
  'day' | 'starts_at' | 'source_url' | 'reminder_minutes' | 'done' | 'value' |
  'task_points' | 'task_reason' | 'task_urgent' | 'task_parent_id' | 'task_relation' | 'depends_on'>> & {
    request_id: string; complete_parent?: boolean; postponement_reason?: string;
  };

export function openDependencies(entry: Entry, entries: Entry[]) {
  return (entry.depends_on ?? []).filter((id) => !entries.some((task) => task.id === id && task.done));
}

export function domainLabel(domain: Domain) {
  return domain.key === 'sport' && domain.name === 'Sport și sănătate' ? 'Sports & Health' : domain.name;
}

export function entryTitle(entry: Entry) {
  if (entry.goal_key === 'gym' && entry.kind === 'resolution' && entry.title === 'Trei antrenamente la sală pe săptămână') {
    return 'Three workouts a week';
  }
  if (entry.goal_key === 'gym' && entry.kind === 'checkin' && entry.title === 'Antrenament la sală') return 'Workout';
  if (entry.goal_key === 'nutrition' && entry.title === 'Alimentație') return 'Nutrition';
  return entry.title;
}

export function entryNotes(entry: Entry) {
  return entry.goal_key === 'nutrition' && entry.kind === 'resolution' && entry.notes === 'Bifează zilele în care ești mulțumit de alimentație.'
    ? 'Log the days you are happy with how you ate.' : entry.notes;
}

export const today = () => Temporal.Now.plainDateISO(zone);
export const weekOf = (date: Temporal.PlainDate) => {
  const monday = date.subtract({ days: date.dayOfWeek - 1 });
  return Array.from({ length: 7 }, (_, index) => monday.add({ days: index }));
};

export const dateOf = (entry: Entry) =>
  entry.starts_at ? Temporal.Instant.from(entry.starts_at).toZonedDateTimeISO(zone).toPlainDate().toString() : entry.day;

export function localStart(input: string) {
  return Temporal.PlainDateTime.from(input).toZonedDateTime(zone, { disambiguation: 'reject' }).toInstant().toString();
}

export function asInput(instant: string) {
  return Temporal.Instant.from(instant).toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: 'minute' });
}

export const sportLabels = { football: 'Football', tennis: 'Tennis', f1: 'Formula 1', other: 'Other sports' } as const;
export type Sport = keyof typeof sportLabels;

export function sportOf(entry: Entry): Sport | null {
  if (entry.kind !== 'event' || !entry.tracking_key || !entry.starts_at) return null;
  const prefix = entry.tracking_key.split(':', 1)[0];
  switch (prefix) {
    case 'football': case 'fotbal': return 'football';
    case 'tennis': case 'tenis': return 'tennis';
    case 'f1': case 'formula-1': return 'f1';
    default: return 'other';
  }
}

export function calendarEventHref(entry: Entry) {
  const day = dateOf(entry);
  return day ? `#calendar/${day}` : '#calendar';
}

export function dateLabel(date: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' }) {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
}

export function timeLabel(instant: string, options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }) {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: zone }).format(new Date(instant));
}

export function orderScheduled(a: Entry, b: Entry) {
  return (a.starts_at ?? a.day ?? '').localeCompare(b.starts_at ?? b.day ?? '');
}

export function urgentFirst(a: Entry, b: Entry) {
  return Number(!!b.task_urgent) - Number(!!a.task_urgent);
}

export function searchText(input: string) {
  return input.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}
