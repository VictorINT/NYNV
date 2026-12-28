import { useEffect, useState, type ReactNode } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { saveWeeklyPriorities, taskPostponements, weeklyReview, type TaskPostponement } from './api';
import { dateLabel, openDependencies, searchText, timeLabel, weekOf, zone, type Entry } from './model';
import { entryHref, openEntry } from './navigation';

const rangeDate = (date: string) => dateLabel(date, { day: 'numeric', month: 'short' });
const longDate = (date: string) => dateLabel(date, { day: 'numeric', month: 'short', year: 'numeric' });

function ReviewLink({ id, children }: { id: string; children: ReactNode }) {
  return <a href={entryHref(id)} onClick={(event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openEntry(id);
  }}>{children}</a>;
}

export function PostponementTimeline({ history, showTitle = false }: { history: TaskPostponement[]; showTitle?: boolean }) {
  if (!history.length) return <p className="empty">No postponements recorded.</p>;
  return <ul className="entries review-entries">{history.map((item, index) => <li key={`${item.task_id}/${item.changed_at}/${index}`}>
    {showTitle && <ReviewLink id={item.task_id}>{item.title}</ReviewLink>}
    <p>{longDate(item.previous_day)} → {item.next_day ? longDate(item.next_day) : 'No due date'}</p>
    <p className="date-line">{item.reason ?? 'No reason recorded'}</p>
    <time className="date-line" dateTime={item.changed_at}>
      {timeLabel(item.changed_at, { day: 'numeric', month: 'short', year: 'numeric' })}
    </time>
  </li>)}</ul>;
}

export function TaskHistory({ id }: { id: string }) {
  const [history, setHistory] = useState<TaskPostponement[]>();
  const [failed, setFailed] = useState(false);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    taskPostponements(id).then((result) => { if (active) setHistory(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [id, request]);

  return failed ? <p className="feedback error" role="alert">Could not load history. <button className="text-button"
    type="button" onClick={() => setRequest((value) => value + 1)}>Retry</button></p>
    : history ? <PostponementTimeline history={history} /> : <p className="empty" role="status">Loading history…</p>;
}

function ReviewSection({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return <section className="panel review-section" aria-label={title}>
    <div className="section-head"><h2>{title}</h2><span className="task-points">{count}</span></div>
    {children}
  </section>;
}

export function WeeklyReview({ entries, week, today }: {
  entries: Entry[]; week: Temporal.PlainDate; today: Temporal.PlainDate;
}) {
  const [postponed, setPostponed] = useState<TaskPostponement[]>();
  const [priorities, setPriorities] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState(0);
  const monday = week.toString();
  const next = week.add({ days: 7 });
  const upcoming = next.toString();
  const end = week.add({ days: 6 }).toString();
  const tasks = entries.filter((entry) => entry.kind === 'task');
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const completed = tasks.filter((task) => {
    if (!task.done || !task.task_completed_at) return false;
    const day = Temporal.Instant.from(task.task_completed_at).toZonedDateTimeISO(zone).toPlainDate().toString();
    return day >= monday && day <= end;
  }).sort((a, b) => b.task_completed_at!.localeCompare(a.task_completed_at!));
  const blocked = tasks.filter((task) => !task.done && openDependencies(task, tasks).length > 0);
  const inbox = entries.filter((entry) => entry.kind === 'inbox');
  const candidates = tasks.filter((task) => !task.done && !priorities.includes(task.id) &&
    searchText(task.title).includes(searchText(query)));
  const changed = priorities.join() !== saved.join();

  useEffect(() => {
    let active = true;
    setError('');
    weeklyReview(monday).then((report) => {
      if (!active) return;
      setPostponed(report.postponed);
      setPriorities(report.priorities);
      setSaved(report.priorities);
    }).catch((problem: Error) => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [monday, request]);

  async function savePlan() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await saveWeeklyPriorities(monday, priorities);
      setSaved(result);
      setNotice('Priorities saved.');
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  return <>
    <header className="view-heading">
      <div><h1>Weekly Review</h1><p className="date-line review-period">{rangeDate(monday)} – {longDate(end)}</p></div>
      <nav className="task-actions" aria-label="Review weeks">
        <a className="secondary" href={`#review/${week.subtract({ days: 7 })}`} aria-label="Previous week">
          <ChevronLeft size={17} aria-hidden="true" /> Previous
        </a>
        {Temporal.PlainDate.compare(week, weekOf(today)[0]) < 0 && <a className="secondary" href={`#review/${next}`} aria-label="Next week">
          Next <ChevronRight size={17} aria-hidden="true" />
        </a>}
      </nav>
    </header>
    {error && <div className="feedback error page-error" role="alert"><span>{error}</span>
      {!postponed && <button className="secondary" onClick={() => setRequest((value) => value + 1)}>Retry</button>}</div>}
    <div className="review-grid">
      <div className="review-stack">
        <ReviewSection title="Completed this week" count={completed.length}>
          {completed.length ? <>
            <p className="date-line">{completed.reduce((sum, task) => sum + (task.task_points ?? 0), 0)} story points completed</p>
            <ul className="entries review-entries">{completed.map((task) => <li key={task.id}>
              <div className="review-task-line">
                <ReviewLink id={task.id}>{task.title}</ReviewLink>
                {!!task.task_points && <span className="task-points">{task.task_points} pts</span>}
              </div>
            </li>)}</ul>
          </> : <p className="empty">No recorded completions this week.</p>}
        </ReviewSection>
        <ReviewSection title="Postponed this week" count={postponed?.length}>
          {postponed ? <PostponementTimeline history={postponed} showTitle /> :
            !error && <p className="empty" role="status">Loading postponements…</p>}
        </ReviewSection>
        <ReviewSection title="Blocked now" count={blocked.length}>
          {blocked.length ? <ul className="entries review-entries">{blocked.map((task) => <li key={task.id}>
            <ReviewLink id={task.id}>{task.title}</ReviewLink>
            <p className="date-line">Waiting on {openDependencies(task, tasks).map((id) => byId.get(id)?.title ?? 'a prerequisite').join(', ')}</p>
          </li>)}</ul> : <p className="empty">No blocked tasks.</p>}
        </ReviewSection>
        <ReviewSection title="Inbox to sort" count={inbox.length}>
          {inbox.length ? <>
            <ul className="entries review-entries">{inbox.slice(0, 5).map((entry) => <li key={entry.id}>
              <ReviewLink id={entry.id}>{entry.title}</ReviewLink>
            </li>)}</ul>
            <a className="text-button" href="#inbox">Open inbox</a>
          </> : <p className="empty">Your inbox is clear.</p>}
        </ReviewSection>
      </div>
      <section className="panel review-plan" aria-label="Next week priorities">
        <h2>Next week’s priorities</h2>
        <p className="date-line">{rangeDate(upcoming)} – {longDate(next.add({ days: 6 }).toString())}</p>
        <p className="date-line review-selected">{priorities.length} of 3 selected</p>
        {priorities.length > 0 && <ol className="review-priority-list">{priorities.map((id) => <li key={id}>
          {byId.has(id) ? <ReviewLink id={id}>{byId.get(id)?.title}</ReviewLink> : <span>Unavailable task</span>}
          <button type="button" className="text-button" disabled={busy} onClick={() => setPriorities((current) => current.filter((value) => value !== id))}
            aria-label={`Remove ${byId.get(id)?.title ?? 'unavailable task'} from priorities`}>Remove</button>
        </li>)}</ol>}
        <label className="search-field review-search"><input type="search" aria-label="Find a priority" placeholder="Find an open task"
          value={query} onChange={(event) => setQuery(event.target.value)} disabled={!postponed || busy} /></label>
        <div className="review-options">
          {candidates.slice(0, 12).map((task) => (
            <button type="button" className="secondary" key={task.id} disabled={!postponed || busy || priorities.length >= 3}
              onClick={() => setPriorities((current) => [...current, task.id])}>{task.title}</button>
          ))}
        </div>
        {postponed && !candidates.length && priorities.length < 3 && <p className="empty">
          {query ? 'No matching open tasks.' : 'No other open tasks to choose from.'}
        </p>}
        <button className="primary" type="button" disabled={!postponed || busy || !changed} onClick={() => void savePlan()}>
          {busy ? 'Saving…' : 'Save priorities'}
        </button>
        {notice && <p className="date-line" role="status">{notice}</p>}
      </section>
    </div>
  </>;
}
