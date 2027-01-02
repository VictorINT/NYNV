import { useState, type ReactNode } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import {
  Activity, ArrowLeft, ArrowRight, Bell, CalendarDays, Check, Circle, Clapperboard,
  Dumbbell, Flag, Inbox, Layers3, Leaf, Lightbulb, Minus, Plus, Search, Sun,
} from 'lucide-react';
import { dateLabel, dateOf, domainLabel, entryNotes, entryTitle, kinds, locale, openDependencies, orderScheduled, searchText, sportLabels, sportOf, timeLabel, urgentFirst, weekOf, type Entry, type Goal, type Snapshot } from './model';
import type { FormOptions } from './EntryForm';
import { entryHref, openEntry } from './navigation';
import { FocusSlotLink, useFocus } from './FocusSessions';

export const navigation = [
  { path: 'azi', name: 'Today', icon: Sun }, { path: 'domenii', name: 'Areas', icon: Layers3 },
  { path: 'calendar', name: 'Calendar', icon: CalendarDays }, { path: 'inbox', name: 'Inbox', icon: Inbox },
  { path: 'de-vazut', name: 'Watchlist', icon: Clapperboard },
  { path: 'startups', name: 'Startup Ideas', shortName: 'Ideas', icon: Lightbulb },
] as const;

const icons = { task: Circle, event: CalendarDays, resolution: Flag, checkin: Activity, watch: Clapperboard, inbox: Inbox };

export function EntryList({ entries, onToggle, empty, dates = true, today, agenda = false, taskContext }: {
  entries: Entry[]; onToggle: (entry: Entry) => Promise<void>; empty: string; dates?: boolean; today?: string; agenda?: boolean; taskContext?: Entry[];
}) {
  if (!entries.length) return <p className="empty">{empty}</p>;
  return <ul className="entries">{entries.map((entry) => <EntryRow entry={entry} onToggle={onToggle} dates={dates} today={today} agenda={agenda}
    blocked={!!taskContext && !entry.done && openDependencies(entry, taskContext).length > 0} key={entry.id} />)}</ul>;
}

function EntryRow({ entry, onToggle, dates, today, agenda, blocked }: {
  entry: Entry; onToggle: (entry: Entry) => Promise<void>; dates: boolean; today?: string; agenda: boolean; blocked: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const Icon = icons[entry.kind];
  const date = dateOf(entry);
  const title = entryTitle(entry);
  const sport = sportOf(entry);
  const funLabel = sport ? `Fun · ${sport === 'other' ? 'Sports' : sportLabels[sport]}` : '';
  const dayLabel = dates && date ? dateLabel(date, { day: 'numeric', month: 'short' }) : kinds[entry.kind];
  const overdue = !!(today && date && date < today && !entry.done);
  const lateDays = overdue ? Temporal.PlainDate.from(date!).until(Temporal.PlainDate.from(today!)).days : 0;
  const meta = sport || agenda || (today && date === today) ? '' :
    lateDays ? `${lateDays} ${lateDays === 1 ? 'day' : 'days'} overdue · Due ${dayLabel}` : dayLabel;
  const postponements = entry.postponement_count ? `Postponed ${entry.postponement_count}×` : '';
  const urgent = entry.kind === 'task' && !entry.done && entry.task_urgent;
  const time = entry.starts_at ? timeLabel(entry.starts_at) : '';
  async function toggle() {
    setBusy(true);
    try { await onToggle(entry); } finally { setBusy(false); }
  }
  return <li className="entry-row">
    {entry.kind === 'task' ? <button className={entry.done ? 'task-toggle checked' : 'task-toggle'} type="button"
      aria-label={`Complete: ${title}`} aria-pressed={entry.done} onClick={toggle} disabled={busy || blocked} title={blocked ? 'Finish prerequisites first' : undefined}>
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
      {(urgent || meta || time || funLabel || blocked || postponements || entry.value !== null) && <span className={`entry-meta${overdue ? ' overdue' : ''}`}>
        {urgent && <span className="urgent-badge">Urgent</span>}
        {funLabel && <span className="fun-event">{funLabel}</span>}
        {[blocked ? 'Blocked' : '', meta, time, postponements, entry.value?.toLocaleString(locale)].filter(Boolean).join(' · ')}
      </span>}
    </a>
    {entry.reminder_at && <span className="has-reminder" title="Reminder on"><Bell size={15} aria-label="Reminder on" /></span>}
  </li>;
}

type ViewProps = {
  data: Snapshot; date: Temporal.PlainDate; onToggle: (entry: Entry) => Promise<void>;
  onAdd: (options?: FormOptions) => void; onGoal: (goal: Goal, updated: number) => Promise<void>;
};

const weeklyGoals = [
  { key: 'gym', label: 'Workouts', icon: Dumbbell, target: 3, unit: 'workouts', button: 'Log workout' },
  { key: 'nutrition', label: 'Nutrition', icon: Leaf, target: 7, unit: 'days logged', button: 'Log today' },
] as const;
type WeeklyGoal = typeof weeklyGoals[number];

function goalCheckIns(entries: Entry[]) {
  const days = new Map<string, Partial<Record<Goal, number>>>();
  for (const entry of entries) {
    if (entry.kind !== 'checkin' || !entry.goal_key || !entry.day || !entry.value || entry.value < 0) continue;
    const day = days.get(entry.day) ?? {};
    day[entry.goal_key] = entry.value;
    days.set(entry.day, day);
  }
  return days;
}

function goalValue(checkIns: ReturnType<typeof goalCheckIns>, key: Goal, day: string) {
  const value = checkIns.get(day)?.[key] ?? 0;
  return key === 'nutrition' ? Number(value > 0) : value;
}

function GoalBar({ goal: { key, target }, values }: { goal: WeeklyGoal; values: number[] }) {
  const total = values.reduce((sum, value) => sum + value, 0);
  return <div className="steps" aria-hidden="true">
    {Array.from({ length: target }, (_, index) => <span className={(key === 'gym' ? index < total : values[index] > 0)
      ? 'filled' : ''} key={index} />)}
  </div>;
}

function GoalActions({ goal: { key, button }, value, onGoal }: {
  goal: WeeklyGoal; value: number; onGoal: ViewProps['onGoal'];
}) {
  const [busy, setBusy] = useState(false);
  async function record(updated: number) {
    setBusy(true);
    try { await onGoal(key, updated); } finally { setBusy(false); }
  }
  return key === 'gym' ? <div className="goal-actions">
    <button type="button" className="goal-button" disabled={busy || value >= 99}
      onClick={() => record(value + 1)}><Plus size={16} aria-hidden="true" />{button}</button>
    {value > 0 && <button type="button" className="goal-button" disabled={busy}
      aria-label="Remove one workout from today" onClick={() => record(value - 1)}><Minus size={16} aria-hidden="true" /></button>}
  </div> : <button type="button" className="goal-button" aria-pressed={value > 0} disabled={busy}
    onClick={() => record(value > 0 ? 0 : 1)}>
    {value > 0 ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}{button}
  </button>;
}

function Progress({ data, date, onGoal }: Pick<ViewProps, 'data' | 'date' | 'onGoal'>) {
  const week = weekOf(date).map(String);
  const checkIns = goalCheckIns(data.entries);
  return <div className="progress-grid">{weeklyGoals.map((goal) => {
    const { key, label, icon: Icon, target, unit } = goal;
    const values = week.map((day) => goalValue(checkIns, key, day));
    return <article className="progress-card" key={key}>
      <div className="progress-head">
        <h3><Icon size={17} aria-hidden="true" />{label}</h3>
        <span className="score"><strong>{values.reduce((sum, value) => sum + value, 0)}</strong> / {target}<span className="sr-only"> {unit}</span></span>
      </div>
      <GoalBar goal={goal} values={values} />
      <GoalActions goal={goal} value={goalValue(checkIns, key, date.toString())} onGoal={onGoal} />
    </article>;
  })}</div>;
}

export function Today({ data, date, onToggle, onGoal }: ViewProps) {
  const dateKey = date.toString();
  const { data: focus } = useFocus(dateKey, dateKey);
  const week = weekOf(date);
  const overdue = data.entries.filter((entry) => entry.kind === 'task' && entry.day && entry.day < dateKey && !entry.done)
    .sort((a, b) => urgentFirst(a, b) || orderScheduled(a, b));
  const tasks = data.entries.filter((entry) => entry.kind === 'task' && entry.day === dateKey)
    .sort((a, b) => Number(a.done) - Number(b.done) || urgentFirst(a, b) || orderScheduled(a, b));
  const upcoming = data.entries.filter((entry) => entry.starts_at && Date.parse(entry.starts_at) >= Date.now())
    .sort(orderScheduled).slice(0, 4);
  const openTasks = tasks.filter((entry) => !entry.done).length;
  return <>
    <header className="view-heading today-heading">
      <div><time className="date-line" dateTime={dateKey}>{dateLabel(dateKey, { weekday: 'long', day: 'numeric', month: 'long' })}</time><h1>Today</h1></div>
      <div className="task-actions">
        <a className="secondary" href="#tasks">Task board</a>
        <a className="secondary" href="#review">Weekly Review</a>
        <a className="secondary" href="#year">2027 Overview</a>
      </div>
    </header>
    <div className="today-grid">
      <div className="today-task-stack">
        {overdue.length > 0 && <section className="panel today-panel overdue-panel" aria-labelledby="today-overdue">
          <div className="today-panel-head">
            <h2 id="today-overdue">Overdue</h2><span className="open-count">{overdue.length} open</span>
          </div>
          <EntryList entries={overdue} onToggle={onToggle} empty="" today={dateKey} taskContext={data.entries} />
        </section>}
        <section className="panel today-panel" aria-labelledby="today-tasks">
          <div className="today-panel-head">
            <h2 id="today-tasks">To do today</h2>
            {tasks.length > 0 && <span className="open-count">{openTasks} open</span>}
          </div>
          <EntryList entries={tasks} onToggle={onToggle} empty="No tasks due today." today={dateKey} taskContext={data.entries} />
        </section>
      </div>
      <div className="today-side">
        {focus?.slots[0] && <FocusSlotLink slot={focus.slots[0]} />}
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

function GoalTracker({ active, todayDate, checkIns, onGoal }: {
  active: Temporal.PlainDate; todayDate: Temporal.PlainDate; checkIns: ReturnType<typeof goalCheckIns>;
  onGoal: ViewProps['onGoal'];
}) {
  const week = weekOf(active).map(String);
  const todayKey = todayDate.toString();
  const activeKey = active.toString();
  const upcoming = week[0] > todayKey;
  const ended = week[6] < todayKey;
  const formatRange = (day: string) => dateLabel(day, { day: 'numeric', month: 'short' });
  return <section className="panel goal-tracker" aria-labelledby="calendar-goal-title">
    <header className="section-head">
      <h2 id="calendar-goal-title">Goal tracker</h2>
      <span className="week-range">{formatRange(week[0])} – {formatRange(week[6])}</span>
    </header>
    <div className="tracker-goals">
      {weeklyGoals.map((goal) => {
        const { key, label, target, unit, icon: Icon } = goal;
        const values = week.map((day) => goalValue(checkIns, key, day));
        const total = values.reduce((sum, value) => sum + value, 0);
        const reached = total >= target;
        const dailyValue = goalValue(checkIns, key, activeKey);
        const status = reached ? 'Goal met' : upcoming ? 'Upcoming' : !total ? 'No check-ins' : ended ? 'Target not reached' : 'In progress';
        return <article className="tracker-goal" key={key}>
          <div className="progress-head">
            <h3><Icon className={`marker-${key}`} size={18} aria-hidden="true" />{label}</h3>
            <span className="tracker-total"><strong>{total}</strong> / {target} {unit}</span>
          </div>
          <GoalBar goal={goal} values={values} />
          <div className="tracker-detail">
            <span className={reached ? 'tracker-status met' : 'tracker-status'}>
              {reached && <Check size={15} aria-hidden="true" />}{status}
            </span>
            {activeKey <= todayKey && <span>{formatRange(activeKey)} · {dailyValue === 0 ? 'No log'
              : key === 'gym' ? `${dailyValue} ${dailyValue === 1 ? 'workout' : 'workouts'}` : 'Logged'}</span>}
          </div>
          {activeKey === todayKey && <GoalActions goal={goal} value={dailyValue} onGoal={onGoal} />}
        </article>;
      })}
    </div>
  </section>;
}

export function Calendar({ data, date, onToggle, onGoal, selected }: ViewProps & { selected: string }) {
  const active = calendarDate(selected, date);
  const monthFirst = active.with({ day: 1 });
  const checkIns = goalCheckIns(data.entries);
  const start = weekOf(monthFirst)[0];
  const slots = Math.ceil((monthFirst.dayOfWeek - 1 + monthFirst.daysInMonth) / 7) * 7;
  const { data: focus, error: focusError } = useFocus(start.toString(), start.add({ days: slots - 1 }).toString());
  const focusDays = new Map(focus?.slots.map((slot) => [slot.day, slot]));
  const activeSlot = focusDays.get(active.toString());
  const scheduled = data.entries.filter((entry) => (entry.kind === 'event' || entry.kind === 'task') && dateOf(entry)).sort(orderScheduled);
  const byDay = new Map<string, Entry[]>();
  for (const entry of scheduled) {
    const day = dateOf(entry)!;
    byDay.set(day, [...(byDay.get(day) ?? []), entry]);
  }
  return <>
    <header className="view-heading"><h1>Calendar</h1><a className="secondary" href={`#focus/${active}`}>Focus sessions</a></header>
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
            const key = day.toString();
            const scheduledToday = byDay.get(key) ?? [];
            const count = scheduledToday.length;
            const sportsCount = scheduledToday.filter((entry) => sportOf(entry)).length;
            const workouts = goalValue(checkIns, 'gym', key);
            const nutrition = goalValue(checkIns, 'nutrition', key);
            const details = [
              dateLabel(key), count && `${count} ${count === 1 ? 'entry' : 'entries'}`,
              sportsCount && `${sportsCount} ${sportsCount === 1 ? 'sports event' : 'sports events'}`,
              focusDays.has(key) && 'Focus session',
              workouts && `${workouts} ${workouts === 1 ? 'workout' : 'workouts'} logged`, nutrition && 'Nutrition logged',
            ].filter(Boolean);
            return <a key={key} className={day.month === active.month ? '' : 'outside'} href={`#calendar/${day}`}
              aria-current={day.equals(active) ? 'date' : undefined} aria-label={details.join(', ')}>
              <span>{day.day}</span>
              <span className="calendar-markers" aria-hidden="true">
                {count > 0 && <span className={sportsCount ? 'day-dot sports-dot' : 'day-dot'} />}
                {focusDays.has(key) && <span className="day-dot focus-dot" />}
                {workouts > 0 && <Dumbbell className="marker-gym" size={12} />}
                {nutrition > 0 && <Leaf className="marker-nutrition" size={12} />}
              </span>
            </a>;
          })}
        </div>
        <ul className="calendar-legend">
          <li><span className="day-dot" />Scheduled</li>
          <li><span className="day-dot sports-dot" />Sports</li>
          <li><span className="day-dot focus-dot" />Focus</li>
          {weeklyGoals.map(({ key, label, icon: Icon }) => <li key={key}>
            <Icon className={`marker-${key}`} size={15} aria-hidden="true" />{label}
          </li>)}
        </ul>
      </section>
      <div className="calendar-side">
        {activeSlot && <FocusSlotLink slot={activeSlot} />}
        {focusError && <p className="date-line" role="status">Focus sessions could not load.</p>}
        <GoalTracker active={active} todayDate={date} checkIns={checkIns} onGoal={onGoal} />
        <section className="panel">
          <div className="section-head"><h2>{dateLabel(active.toString())}</h2>
            {!active.equals(date) && <a className="text-button" href="#calendar">Today</a>}
          </div>
          <EntryList entries={byDay.get(active.toString()) ?? []} dates={false} onToggle={onToggle} empty="No entries on this date." taskContext={data.entries} />
        </section>
      </div>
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
