import { useState } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import {
  Activity, ArrowLeft, ArrowRight, Bell, CalendarDays, Check, Circle, Clapperboard,
  Dumbbell, Flag, Inbox, Layers3, Leaf, Minus, Plus, Search, Sun,
} from 'lucide-react';
import { dateLabel, dateOf, kinds, orderScheduled, searchText, timeLabel, weekOf, type Entry, type Goal, type Snapshot } from './model';
import type { FormOptions } from './EntryForm';

export const navigation = [
  { path: 'azi', name: 'Azi', icon: Sun }, { path: 'domenii', name: 'Domenii', icon: Layers3 },
  { path: 'calendar', name: 'Calendar', icon: CalendarDays }, { path: 'inbox', name: 'Inbox', icon: Inbox },
  { path: 'de-vazut', name: 'De văzut', icon: Clapperboard },
] as const;

const icons = { task: Circle, event: CalendarDays, resolution: Flag, checkin: Activity, watch: Clapperboard, inbox: Inbox };

export function EntryList({ entries, onToggle, empty, dates = true }: {
  entries: Entry[]; onToggle: (entry: Entry) => Promise<void>; empty: string; dates?: boolean;
}) {
  if (!entries.length) return <p className="empty">{empty}</p>;
  return <ul className="entries">{entries.map((entry) => <EntryRow entry={entry} onToggle={onToggle} dates={dates} key={entry.id} />)}</ul>;
}

function EntryRow({ entry, onToggle, dates }: { entry: Entry; onToggle: (entry: Entry) => Promise<void>; dates: boolean }) {
  const [busy, setBusy] = useState(false);
  const Icon = icons[entry.kind];
  const date = dateOf(entry);
  async function toggle() {
    setBusy(true);
    try { await onToggle(entry); } finally { setBusy(false); }
  }
  return <li className="entry-row">
    {entry.kind === 'task' ? <button className={entry.done ? 'task-toggle checked' : 'task-toggle'} type="button"
      aria-label={`Finalizează: ${entry.title}`} aria-pressed={entry.done} onClick={toggle} disabled={busy}>
      {entry.done && <Check size={15} />}
    </button> : <span className="entry-icon"><Icon size={17} /></span>}
    <a className="entry-link" href={`#intrare/${entry.id}`}>
      <strong className={entry.done ? 'done' : ''}>{entry.title}</strong>
      <span className="entry-meta">
        {dates && date ? dateLabel(date, { day: 'numeric', month: 'short' }) : kinds[entry.kind]}
        {entry.starts_at && ` · ${timeLabel(entry.starts_at)}`}
        {entry.value !== null && ` · ${entry.value.toLocaleString('ro-RO')}`}
      </span>
    </a>
    {entry.reminder_at && <span className="has-reminder" title="Reminder activ"><Bell size={15} aria-label="Reminder activ" /></span>}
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
    { key: 'gym', label: 'Antrenamente la sală', icon: Dumbbell, target: 3, button: 'Antrenament azi' },
    { key: 'nutrition', label: 'Alimentație', icon: Leaf, target: 7, button: 'Mulțumit azi' },
  ] as const).map(({ key, label, icon: Icon, target, button }) => {
    const records = data.entries.filter((entry) => entry.kind === 'checkin' && entry.goal_key === key && entry.day && week.includes(entry.day));
    const loggedToday = records.find((entry) => entry.day === dateKey)?.value ?? 0;
    const total = records.reduce((sum, entry) => sum + (entry.value ?? 0), 0);
    async function record(updated: number) {
      setBusy(key);
      try { await onGoal(key, updated); } finally { setBusy(null); }
    }
    return <article className="progress-card" key={key}>
      <div className="progress-head"><span className="progress-icon"><Icon size={20} /></span><h3>{label}</h3></div>
      <p className="score"><strong>{total}</strong><span> / {target} {key === 'gym' ? 'antrenamente' : 'zile bifate'}</span></p>
      <div className="steps" aria-hidden="true">
        {Array.from({ length: target }, (_, index) => <span className={key === 'gym' ? index < total ? 'filled' : '' :
          records.some((entry) => entry.day === week[index]) ? 'filled' : ''} key={index} />)}
      </div>
      {key === 'gym' ? <div className="goal-actions">
        <button type="button" className="goal-button" disabled={busy !== null || loggedToday >= 99}
          onClick={() => record(loggedToday + 1)}><Plus size={16} />{button}</button>
        {loggedToday > 0 && <button type="button" className="goal-button" disabled={busy !== null}
          aria-label="Scade un antrenament de azi" onClick={() => record(loggedToday - 1)}><Minus size={16} /></button>}
      </div> : <button type="button" className="goal-button" aria-pressed={loggedToday > 0} disabled={busy !== null}
        onClick={() => record(loggedToday > 0 ? 0 : 1)}>
        {loggedToday ? <Check size={16} /> : <Plus size={16} />}{button}
      </button>}
    </article>;
  })}</div>;
}

export function Today({ data, date, onToggle, onAdd, onGoal }: ViewProps) {
  const dateKey = date.toString();
  const week = weekOf(date);
  const tasks = data.entries.filter((entry) => entry.kind === 'task' && (entry.day === dateKey ||
    (entry.day && entry.day < dateKey && !entry.done))).sort((a, b) => Number(a.done) - Number(b.done) || orderScheduled(a, b));
  const upcoming = data.entries.filter((entry) => entry.starts_at && Date.parse(entry.starts_at) >= Date.now())
    .sort(orderScheduled).slice(0, 4);
  return <>
    <header className="view-heading today-heading">
      <div><p className="date-line">{dateLabel(dateKey, { weekday: 'long', day: 'numeric', month: 'long' })}</p><h1>Azi</h1></div>
      <div className="weekstrip" aria-label="Săptămâna curentă">
        {week.map((day) => <a key={day.toString()} className={day.equals(date) ? 'current' : ''} href={`#calendar/${day}`}
          aria-label={dateLabel(day.toString(), { weekday: 'long', day: 'numeric', month: 'long' })}
          aria-current={day.equals(date) ? 'date' : undefined}>
          <span>{dateLabel(day.toString(), { weekday: 'short' }).replace('.', '')}</span><b>{day.day}</b>
        </a>)}
      </div>
    </header>
    <div className="today-grid">
      <section className="panel">
        <div className="section-head"><h2>De făcut azi</h2><button className="text-button" onClick={() => onAdd({ kind: 'task', day: dateKey })}><Plus size={17} /> Task</button></div>
        <EntryList entries={tasks} onToggle={onToggle} empty="Niciun task de făcut azi." />
      </section>
      <section className="panel">
        <div className="section-head"><h2>Urmează</h2><a className="text-button" href="#calendar">Calendar</a></div>
        <EntryList entries={upcoming} onToggle={onToggle} empty="Niciun eveniment în perioada următoare." />
      </section>
    </div>
    <section className="weekly">
      <div className="section-head"><h2>Progresul săptămânii</h2>
        <span className="week-range">{dateLabel(week[0].toString(), { day: 'numeric', month: 'short' })} – {dateLabel(week[6].toString(), { day: 'numeric', month: 'short' })}</span>
      </div>
      <Progress data={data} date={date} onGoal={onGoal} />
    </section>
  </>;
}

export function Domains({ data, date, onToggle, onAdd, onGoal, selected, newDomain }: ViewProps & {
  selected: string; newDomain: () => void;
}) {
  const domain = data.domains.find((candidate) => candidate.id === selected) ?? data.domains[0];
  const entries = data.entries.filter((entry) => entry.domain_id === domain?.id);
  return <>
    <header className="view-heading"><h1>Domenii</h1><button className="secondary" onClick={newDomain}><Plus size={18} /> Domeniu nou</button></header>
    <nav className="tabs" aria-label="Domenii">
      {data.domains.map((item) => <a key={item.id} href={`#domenii/${item.id}`} aria-current={domain?.id === item.id ? 'page' : undefined}>{item.name}</a>)}
    </nav>
    {domain && <>
      {domain.key === 'sport' && <section className="weekly domain-progress"><h2>Progresul săptămânii</h2><Progress data={data} date={date} onGoal={onGoal} /></section>}
      <div className="domain-grid">
        {(['resolution', 'task', 'checkin'] as const).map((kind) => <section key={kind} className="panel">
          <div className="section-head">
            <h2>{({ resolution: 'Rezoluții', task: 'Taskuri', checkin: 'Check-in-uri' })[kind]}</h2>
            <button className="text-button" onClick={() => onAdd({ domain: domain.id, kind })} aria-label={`Adaugă: ${kinds[kind]}`}><Plus size={19} /></button>
          </div>
          <EntryList entries={entries.filter((entry) => entry.kind === kind)} onToggle={onToggle} empty="Nicio intrare." />
        </section>)}
      </div>
    </>}
  </>;
}

export function Calendar({ data, date, onToggle, onAdd, selected }: ViewProps & { selected: string }) {
  const active = /^\d{4}-\d{2}-\d{2}$/.test(selected) ? safeDate(selected, date) : date;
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
    <header className="view-heading"><h1>Calendar</h1><button className="secondary" onClick={() => onAdd({ kind: 'event', day: active.toString() })}><Plus size={18} /> Eveniment</button></header>
    <div className="calendar-layout">
      <section className="panel calendar-panel">
        <div className="section-head">
          <h2 className="month">{dateLabel(active.toString(), { month: 'long', year: 'numeric' })}</h2>
          <div className="month-controls">
            <a className="icon-btn" href={`#calendar/${monthFirst.subtract({ months: 1 })}`} aria-label="Luna anterioară"><ArrowLeft size={18} /></a>
            <a className="icon-btn" href={`#calendar/${monthFirst.add({ months: 1 })}`} aria-label="Luna următoare"><ArrowRight size={18} /></a>
          </div>
        </div>
        <div className="calendar-grid">
          {['Lu', 'Ma', 'Mi', 'Jo', 'Vi', 'Sâ', 'Du'].map((day) => <span className="weekday" key={day}>{day}</span>)}
          {Array.from({ length: slots }, (_, index) => {
            const day = start.add({ days: index });
            const count = byDay.get(day.toString())?.length ?? 0;
            return <a key={day.toString()} className={day.month === active.month ? '' : 'outside'} href={`#calendar/${day}`}
              aria-current={day.equals(active) ? 'date' : undefined}
              aria-label={dateLabel(day.toString()) + (count ? `, ${count} intrări` : '')}>
              <span>{day.day}</span>{count > 0 && <span className="day-dot" />}
            </a>;
          })}
        </div>
      </section>
      <section className="panel">
        <div className="section-head"><h2>{dateLabel(active.toString())}</h2>
          {!active.equals(date) && <a className="text-button" href="#calendar">Azi</a>}
        </div>
        <EntryList entries={byDay.get(active.toString()) ?? []} dates={false} onToggle={onToggle} empty="Nicio intrare pentru ziua selectată." />
      </section>
    </div>
  </>;
}

function safeDate(value: string, fallback: Temporal.PlainDate) {
  try {
    const date = Temporal.PlainDate.from(value);
    return date.year >= 1900 && date.year <= 2200 ? date : fallback;
  } catch { return fallback; }
}

export function Collection({ title, entries, onToggle, onAdd, kind, query, onQuery }: {
  title: string; entries: Entry[]; onToggle: ViewProps['onToggle']; onAdd?: ViewProps['onAdd'];
  kind?: 'inbox' | 'watch'; query?: string; onQuery?: (query: string) => void;
}) {
  const matched = query === undefined ? entries : entries.filter((entry) =>
    searchText([entry.title, entry.notes, entry.original_text].filter(Boolean).join(' ')).includes(searchText(query)));
  return <>
    <header className="view-heading"><h1>{title}</h1>
      {onAdd && <button className="secondary" onClick={() => onAdd({ kind })}><Plus size={18} /> Intrare nouă</button>}
    </header>
    {onQuery && <label className="search-field"><Search size={20} /><input type="search" value={query} autoFocus
      aria-label="Caută în intrări" placeholder="Caută după titlu sau notițe" onChange={(event) => onQuery(event.target.value)} /></label>}
    <section className="panel collection">
      <EntryList entries={matched} onToggle={onToggle} empty={query ? 'Niciun rezultat.' : 'Nicio intrare.'} />
    </section>
  </>;
}
