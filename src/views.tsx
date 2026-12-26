import { useState, type ReactNode } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import {
  Activity, ArrowLeft, ArrowRight, Bell, CalendarDays, Check, Circle, Clapperboard,
  Dumbbell, Flag, Inbox, Layers3, Leaf, Lightbulb, Minus, Plus, Search, Sun,
} from 'lucide-react';
import { dateLabel, dateOf, domainLabel, entryNotes, entryTitle, kinds, locale, orderScheduled, searchText, timeLabel, weekOf, type Entry, type Goal, type Snapshot } from './model';
import type { FormOptions } from './EntryForm';
import { entryHref, openEntry } from './navigation';

export const navigation = [
  { path: 'azi', name: 'Today', icon: Sun }, { path: 'domenii', name: 'Areas', icon: Layers3 },
  { path: 'calendar', name: 'Calendar', icon: CalendarDays }, { path: 'inbox', name: 'Inbox', icon: Inbox },
  { path: 'de-vazut', name: 'Watchlist', icon: Clapperboard },
  { path: 'startups', name: 'Startup Ideas', shortName: 'Ideas', icon: Lightbulb },
] as const;

const icons = { task: Circle, event: CalendarDays, resolution: Flag, checkin: Activity, watch: Clapperboard, inbox: Inbox };

export function EntryList({ entries, onToggle, empty, dates = true, today, agenda = false }: {
  entries: Entry[]; onToggle: (entry: Entry) => Promise<void>; empty: string; dates?: boolean; today?: string; agenda?: boolean;
}) {
  if (!entries.length) return <p className="empty">{empty}</p>;
  return <ul className="entries">{entries.map((entry) => <EntryRow entry={entry} onToggle={onToggle} dates={dates} today={today} agenda={agenda} key={entry.id} />)}</ul>;
}

function EntryRow({ entry, onToggle, dates, today, agenda }: {
  entry: Entry; onToggle: (entry: Entry) => Promise<void>; dates: boolean; today?: string; agenda: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const Icon = icons[entry.kind];
  const date = dateOf(entry);
  const title = entryTitle(entry);
  const dayLabel = dates && date ? dateLabel(date, { day: 'numeric', month: 'short' }) : kinds[entry.kind];
  const overdue = !!(today && date && date < today && !entry.done);
  const meta = agenda || (today && date === today) ? '' : overdue ? `Overdue · ${dayLabel}` : dayLabel;
  const time = entry.starts_at ? timeLabel(entry.starts_at) : '';
  async function toggle() {
    setBusy(true);
    try { await onToggle(entry); } finally { setBusy(false); }
  }
  return <li className="entry-row">
    {entry.kind === 'task' ? <button className={entry.done ? 'task-toggle checked' : 'task-toggle'} type="button"
      aria-label={`Complete: ${title}`} aria-pressed={entry.done} onClick={toggle} disabled={busy}>
      {entry.done && <Check size={15} />}
    </button> : agenda && date ? <time className="agenda-date" dateTime={date}>
      <span>{dateLabel(date, { month: 'short' })}</span><b>{dateLabel(date, { day: 'numeric' })}</b>
    </time> : <span className="entry-icon"><Icon size={17} aria-hidden="true" /></span>}
    <a className="entry-link" href={entryHref(entry.id)} onClick={(event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openEntry(entry.id);
    }}>
      <strong className={entry.done ? 'done' : ''}>{title}</strong>
      {(meta || time || entry.value !== null) && <span className={`entry-meta${overdue ? ' overdue' : ''}`}>
        {[meta, time, entry.value?.toLocaleString(locale)].filter(Boolean).join(' · ')}
      </span>}
    </a>
    {entry.reminder_at && <span className="has-reminder" title="Reminder on"><Bell size={15} aria-label="Reminder on" /></span>}
  </li>;
}

type ViewProps = {
  data: Snapshot; date: Temporal.PlainDate; onToggle: (entry: Entry) => Promise<void>;
  onAdd: (options?: FormOptions) => void; onGoal: (goal: Goal, updated: number) => Promise<void>;
};

function Progress({ data, date, onGoal }: Pick<ViewProps, 'data' | 'date' | 'onGoal'>) {
  const [busy, setBusy] = useState<Goal | null>(null);
  const week = weekOf(date).map(String);
  const dateKey = date.toString();
  return <div className="progress-grid">{([
    { key: 'gym', label: 'Workouts', icon: Dumbbell, target: 3, button: 'Log workout' },
    { key: 'nutrition', label: 'Nutrition', icon: Leaf, target: 7, button: 'Log today' },
  ] as const).map(({ key, label, icon: Icon, target, button }) => {
    const records = data.entries.filter((entry) => entry.kind === 'checkin' && entry.goal_key === key && entry.day && week.includes(entry.day));
    const loggedToday = records.find((entry) => entry.day === dateKey)?.value ?? 0;
    const total = records.reduce((sum, entry) => sum + (entry.value ?? 0), 0);
    async function record(updated: number) {
      setBusy(key);
      try { await onGoal(key, updated); } finally { setBusy(null); }
    }
    return <article className="progress-card" key={key}>
      <div className="progress-head">
        <h3><Icon size={17} aria-hidden="true" />{label}</h3>
        <span className="score"><strong>{total}</strong> / {target}<span className="sr-only"> {key === 'gym' ? 'workouts' : 'days logged'}</span></span>
      </div>
      <div className="steps" aria-hidden="true">
        {Array.from({ length: target }, (_, index) => <span className={key === 'gym' ? index < total ? 'filled' : '' :
          records.some((entry) => entry.day === week[index]) ? 'filled' : ''} key={index} />)}
      </div>
      {key === 'gym' ? <div className="goal-actions">
        <button type="button" className="goal-button" disabled={busy !== null || loggedToday >= 99}
          onClick={() => record(loggedToday + 1)}><Plus size={16} />{button}</button>
        {loggedToday > 0 && <button type="button" className="goal-button" disabled={busy !== null}
          aria-label="Remove one workout from today" onClick={() => record(loggedToday - 1)}><Minus size={16} /></button>}
      </div> : <button type="button" className="goal-button" aria-pressed={loggedToday > 0} disabled={busy !== null}
        onClick={() => record(loggedToday > 0 ? 0 : 1)}>
        {loggedToday ? <Check size={16} /> : <Plus size={16} />}{button}
      </button>}
    </article>;
  })}</div>;
}

export function Today({ data, date, onToggle, onGoal }: ViewProps) {
  const dateKey = date.toString();
  const week = weekOf(date);
  const tasks = data.entries.filter((entry) => entry.kind === 'task' && (entry.day === dateKey ||
    (entry.day && entry.day < dateKey && !entry.done))).sort((a, b) => Number(a.done) - Number(b.done) || orderScheduled(a, b));
  const upcoming = data.entries.filter((entry) => entry.starts_at && Date.parse(entry.starts_at) >= Date.now())
    .sort(orderScheduled).slice(0, 4);
  const openTasks = tasks.filter((entry) => !entry.done).length;
  return <>
    <header className="view-heading today-heading">
      <div><time className="date-line" dateTime={dateKey}>{dateLabel(dateKey, { weekday: 'long', day: 'numeric', month: 'long' })}</time><h1>Today</h1></div>
    </header>
    <div className="today-grid">
      <section className="panel today-panel" aria-labelledby="today-tasks">
        <div className="today-panel-head">
          <h2 id="today-tasks">To do today</h2>
          {tasks.length > 0 && <span className="open-count">{openTasks} open</span>}
        </div>
        <EntryList entries={tasks} onToggle={onToggle} empty="No tasks due today." today={dateKey} />
      </section>
      <div className="today-side">
        <section className="agenda" aria-labelledby="today-upcoming">
          <div className="section-head"><h2 id="today-upcoming">Upcoming</h2></div>
          <nav className="weekstrip" aria-label="Current week">
            {week.map((day) => <a key={day.toString()} href={`#calendar/${day}`}
              aria-label={dateLabel(day.toString(), { weekday: 'long', day: 'numeric', month: 'long' })}
              aria-current={day.equals(date) ? 'date' : undefined}>
              <span>{dateLabel(day.toString(), { weekday: 'short' })}</span><b>{day.day}</b>
            </a>)}
          </nav>
          <EntryList entries={upcoming} onToggle={onToggle} empty="No upcoming events." agenda />
        </section>
        <section className="weekly today-weekly" aria-labelledby="today-progress">
          <div className="section-head"><h2 id="today-progress">Weekly progress</h2>
            <span className="week-range">{dateLabel(week[0].toString(), { day: 'numeric', month: 'short' })} – {dateLabel(week[6].toString(), { day: 'numeric', month: 'short' })}</span>
          </div>
          <Progress data={data} date={date} onGoal={onGoal} />
        </section>
      </div>
    </div>
  </>;
}

export function Domains({ data, date, onToggle, onAdd, onGoal, selected, newDomain, summary }: ViewProps & {
  selected: string; newDomain: () => void; summary?: ReactNode;
}) {
  const domain = data.domains.find((candidate) => candidate.id === selected)
    ?? data.domains.find((candidate) => candidate.key === 'sport') ?? data.domains[0];
  const entries = data.entries.filter((entry) => entry.domain_id === domain?.id);
  return <>
    <header className="view-heading"><h1>{summary ? 'Health' : domain ? domainLabel(domain) : 'Areas'}</h1><button className="secondary" onClick={newDomain}><Plus size={18} /> New area</button></header>
    {summary}
    {data.domains.length > 1 && <nav className="tabs saved-areas" aria-label="Saved areas">
      {data.domains.map((item) => <a key={item.id} href={`#domenii/${item.id}`} aria-current={domain?.id === item.id ? 'page' : undefined}>{domainLabel(item)}</a>)}
    </nav>}
    {domain && <>
      {domain.key === 'sport' && <section className="weekly domain-progress"><h2>Weekly progress</h2><Progress data={data} date={date} onGoal={onGoal} /></section>}
      <div className="domain-grid">
        {(['resolution', 'task', 'checkin'] as const).map((kind) => <section key={kind} className="panel">
          <div className="section-head">
            <h2>{({ resolution: 'Resolutions', task: 'Tasks', checkin: 'Check-ins' })[kind]}</h2>
            <button className="text-button" onClick={() => onAdd({ domain: domain.id, kind })} aria-label={`Add: ${kinds[kind]}`}><Plus size={19} /></button>
          </div>
          <EntryList entries={entries.filter((entry) => entry.kind === kind)} onToggle={onToggle} empty="No entries yet." />
        </section>)}
      </div>
    </>}
  </>;
}

export function Calendar({ data, date, onToggle, selected }: ViewProps & { selected: string }) {
  const active = calendarDate(selected, date);
  const monthFirst = active.with({ day: 1 });
  const start = weekOf(monthFirst)[0];
  const slots = Math.ceil((monthFirst.dayOfWeek - 1 + monthFirst.daysInMonth) / 7) * 7;
  const scheduled = data.entries.filter((entry) => (entry.kind === 'event' || entry.kind === 'task') && dateOf(entry)).sort(orderScheduled);
  const byDay = new Map<string, Entry[]>();
  for (const entry of scheduled) {
    const day = dateOf(entry)!;
    byDay.set(day, [...(byDay.get(day) ?? []), entry]);
  }
  return <>
    <header className="view-heading"><h1>Calendar</h1></header>
    <div className="calendar-layout">
      <section className="panel calendar-panel">
        <div className="section-head">
          <h2 className="month">{dateLabel(active.toString(), { month: 'long', year: 'numeric' })}</h2>
          <div className="month-controls">
            <a className="icon-btn" href={`#calendar/${monthFirst.subtract({ months: 1 })}`} aria-label="Previous month"><ArrowLeft size={18} /></a>
            <a className="icon-btn" href={`#calendar/${monthFirst.add({ months: 1 })}`} aria-label="Next month"><ArrowRight size={18} /></a>
          </div>
        </div>
        <div className="calendar-grid">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <span className="weekday" key={day}>{day}</span>)}
          {Array.from({ length: slots }, (_, index) => {
            const day = start.add({ days: index });
            const count = byDay.get(day.toString())?.length ?? 0;
            return <a key={day.toString()} className={day.month === active.month ? '' : 'outside'} href={`#calendar/${day}`}
              aria-current={day.equals(active) ? 'date' : undefined}
              aria-label={dateLabel(day.toString()) + (count ? `, ${count} ${count === 1 ? 'entry' : 'entries'}` : '')}>
              <span>{day.day}</span>{count > 0 && <span className="day-dot" />}
            </a>;
          })}
        </div>
      </section>
      <section className="panel">
        <div className="section-head"><h2>{dateLabel(active.toString())}</h2>
          {!active.equals(date) && <a className="text-button" href="#calendar">Today</a>}
        </div>
        <EntryList entries={byDay.get(active.toString()) ?? []} dates={false} onToggle={onToggle} empty="No entries on this date." />
      </section>
    </div>
  </>;
}

export function calendarDate(value: string, fallback: Temporal.PlainDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  try {
    const date = Temporal.PlainDate.from(value);
    return date.year >= 1900 && date.year <= 2200 ? date : fallback;
  } catch { return fallback; }
}

export function Collection({ title, entries, onToggle, query, onQuery }: {
  title: string; entries: Entry[]; onToggle: ViewProps['onToggle']; query?: string; onQuery?: (query: string) => void;
}) {
  const matched = query === undefined ? entries : entries.filter((entry) =>
    searchText([entryTitle(entry), entryNotes(entry), entry.title, entry.notes, entry.original_text].filter(Boolean).join(' ')).includes(searchText(query)));
  return <>
    <header className="view-heading"><h1>{title}</h1></header>
    {onQuery && <label className="search-field"><Search size={20} /><input type="search" value={query} autoFocus
      aria-label="Search entries" placeholder="Search by title or notes" onChange={(event) => onQuery(event.target.value)} /></label>}
    <section className="panel collection">
      <EntryList entries={matched} onToggle={onToggle} empty={query ? 'No matches.' : 'No entries yet.'} />
    </section>
  </>;
}
