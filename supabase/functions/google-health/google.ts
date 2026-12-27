import { Temporal } from 'npm:@js-temporal/polyfill@0.5.1';

const api = 'https://health.googleapis.com/v4/users/me';
const wearable = 'users/me/dataSourceFamilies/google-wearables';
const prefix = 'https://www.googleapis.com/auth/googlehealth';
export const scopes = {
  activity: prefix + '.activity_and_fitness.readonly',
  sleep: prefix + '.sleep.readonly',
  resting: prefix + '.health_metrics_and_measurements.readonly',
};
export type Permissions = { [K in keyof typeof scopes]: boolean };
type CivilDate = { year: number; month: number; day: number };
type Interval = { startTime?: string; startUtcOffset?: string; endTime?: string; endUtcOffset?: string };
type DataPoint = {
  civilStartTime?: { date?: CivilDate };
  steps?: { countSum?: string };
  sleep?: { interval?: Interval; metadata?: { mainSleep?: boolean }; summary?: { minutesAsleep?: string } };
  dailyRestingHeartRate?: { date?: CivilDate; beatsPerMinute?: string };
  exercise?: { interval?: Interval };
};
type Page = { dataPoints?: DataPoint[]; rollupDataPoints?: DataPoint[]; nextPageToken?: string };
type Day = { date: string; steps: number | null; sleepMinutes: number | null; restingBpm: number | null; activities: number | null };

async function pages(url: URL, access: string, body?: object): Promise<DataPoint[]> {
  const values: DataPoint[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 8; page++) {
    if (pageToken && !body) url.searchParams.set('pageToken', pageToken);
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + access, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify({ ...body, pageToken }) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Google Health request failed');
    const data: Page = await response.json();
    values.push(...(body ? data.rollupDataPoints ?? [] : data.dataPoints ?? []));
    pageToken = data.nextPageToken;
    if (!pageToken) return values;
  }
  throw new Error('Google Health response did not finish paginating');
}

function dateKey(date?: CivilDate) {
  return date ? [date.year, date.month, date.day].map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-') : '';
}

function intervalDay(iso?: string, offset?: string) {
  if (!iso || !offset?.endsWith('s')) return '';
  const timestamp = Date.parse(iso) + Number(offset.slice(0, -1)) * 1000;
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : '';
}

function nonnegative(value: string | number | undefined) {
  const number = value == null || value === '' ? NaN : Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function reconcile(type: string, field: string, from: string, to: string) {
  const url = new URL(api + '/dataTypes/' + type + '/dataPoints:reconcile');
  url.searchParams.set('dataSourceFamily', wearable);
  url.searchParams.set('filter', `${field} >= "${from}" AND ${field} < "${to}"`);
  return url;
}

export async function summary(access: string, permissions: Permissions, today = Temporal.Now.plainDateISO('Europe/Bucharest')) {
  const first = today.subtract({ days: 7 });
  const from = first.toString();
  const date = today.toString();
  const tomorrow = today.add({ days: 1 });
  const to = tomorrow.toString();
  const civil = ({ year, month, day }: Temporal.PlainDate) => ({ date: { year, month, day }, time: { hours: 0 } });
  const [steps, sleep, resting, exercises] = await Promise.all([
    permissions.activity ? pages(new URL(api + '/dataTypes/steps/dataPoints:dailyRollUp'), access, {
      range: { start: civil(first), end: civil(tomorrow) }, windowSizeDays: 1, dataSourceFamily: wearable,
    }) : [],
    permissions.sleep ? pages(reconcile('sleep', 'sleep.interval.civil_end_time', from, to), access) : [],
    permissions.resting ? pages(reconcile('daily-resting-heart-rate', 'daily_resting_heart_rate.date', from, to), access) : [],
    permissions.activity ? pages(reconcile('exercise', 'exercise.interval.civil_start_time', from, date), access) : [],
  ]);

  const current = {
    date, steps: null as number | null, restingBpm: null as number | null, lastNightSleepMinutes: null as number | null,
  };
  const days = new Map<string, Day>();
  for (let index = 0; index < 7; index++) {
    const date = first.add({ days: index }).toString();
    days.set(date, { date, steps: null, sleepMinutes: null, restingBpm: null, activities: permissions.activity ? 0 : null });
  }
  for (const point of steps) {
    const key = dateKey(point.civilStartTime?.date);
    const day = key === date ? current : days.get(key);
    if (day) day.steps = nonnegative(point.steps?.countSum);
  }
  for (const point of sleep) {
    const interval = point.sleep?.interval;
    const key = intervalDay(interval?.endTime, interval?.endUtcOffset);
    const minutes = nonnegative(point.sleep?.summary?.minutesAsleep);
    if (minutes === null) continue;
    if (key === date && point.sleep?.metadata?.mainSleep === true) {
      current.lastNightSleepMinutes = Math.max(current.lastNightSleepMinutes ?? 0, minutes);
    }
    const day = days.get(key);
    if (day) day.sleepMinutes = (day.sleepMinutes ?? 0) + minutes;
  }
  for (const point of resting) {
    const key = dateKey(point.dailyRestingHeartRate?.date);
    const day = key === date ? current : days.get(key);
    if (day) day.restingBpm = nonnegative(point.dailyRestingHeartRate?.beatsPerMinute);
  }
  for (const point of exercises) {
    const interval = point.exercise?.interval;
    const day = days.get(intervalDay(interval?.startTime, interval?.startUtcOffset));
    if (day && day.activities !== null) day.activities++;
  }
  return { status: 'connected' as const, permissions, today: current, days: Array.from(days.values()).reverse() };
}
