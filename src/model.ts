import { Temporal } from '@js-temporal/polyfill';

export const zone = 'Europe/Bucharest';
export const kinds = {
  task: 'Task', event: 'Eveniment', resolution: 'Rezoluție', checkin: 'Check-in',
  watch: 'De văzut', inbox: 'Inbox',
};
export type Kind = keyof typeof kinds;
export type Goal = 'gym' | 'nutrition';
export type Domain = { id: string; name: string; key: string | null };
export type Entry = {
  id: string; kind: Kind; title: string; notes: string | null; original_text: string | null;
  domain_id: string | null; day: string | null; starts_at: string | null; source_url: string | null;
  reminder_minutes: number | null; reminder_at: string | null; tracking_key: string | null;
  done: boolean; goal_key: Goal | null; value: number | null; created_at: string;
};
export type Snapshot = { domains: Domain[]; entries: Entry[] };
export type Draft = Partial<Pick<Entry, 'id' | 'title' | 'kind' | 'notes' | 'original_text' | 'domain_id' |
  'day' | 'starts_at' | 'source_url' | 'reminder_minutes' | 'done' | 'value'>> & { request_id: string };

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

export function dateLabel(date: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' }) {
  return new Intl.DateTimeFormat('ro-RO', { ...options, timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
}

export function timeLabel(instant: string, options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }) {
  return new Intl.DateTimeFormat('ro-RO', { ...options, timeZone: zone }).format(new Date(instant));
}

export function orderScheduled(a: Entry, b: Entry) {
  return (a.starts_at ?? a.day ?? '').localeCompare(b.starts_at ?? b.day ?? '');
}

export function searchText(input: string) {
  return input.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('ro-RO').trim();
}
