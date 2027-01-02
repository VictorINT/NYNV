import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, Clock3, ExternalLink, Plus } from 'lucide-react';
import type { Temporal } from '@js-temporal/polyfill';
import { client } from './api';
import { dateLabel, entryTitle, type Entry } from './model';

type Piece = { position: number; minutes: number; label: string | null; offset_minutes: number | null };
type Activity = { id: string; title: string; source_url: string | null; done: number; total: number; next: Piece | null };
export type FocusSlot = { day: string; time: string; minutes: number; activity_id: string | null;
  title: string | null; source_url: string | null; completed: boolean; piece: Piece | null };
type FocusData = { slots: FocusSlot[]; activities: Activity[] };

async function focusRpc<T>(action: string, payload: object): Promise<T> {
  const { data, error } = await client!.rpc('organizer_focus', { action, payload });
  if (error?.code === 'P0001') throw new Error(error.message);
  if (error) throw new Error('Could not update focus sessions. Try again.');
  return data as T;
}

export function useFocus(from: string, through: string, includeActivities = false) {
  const [record, setRecord] = useState<{ key: string; data?: FocusData; error?: string }>();
  const [request, setRequest] = useState(0);
  const key = `${from}/${through}/${includeActivities}`;
  useEffect(() => {
    let active = true;
    focusRpc<FocusData>('read', { from, through, include_activities: includeActivities }).then((data) => {
      if (active) setRecord({ key, data });
    }).catch((problem: Error) => { if (active) setRecord({ key, error: problem.message }); });
    return () => { active = false; };
  }, [from, through, key, includeActivities, request]);

  return { data: record?.key === key ? record.data : undefined, error: record?.key === key ? record.error : undefined,
    reload: () => setRequest((revision) => revision + 1) };
}

const focusHref = (day: string) => `#focus/${day}`;

function pieceLabel(piece: Piece) {
  return piece.label ?? `Minutes ${piece.offset_minutes}–${(piece.offset_minutes ?? 0) + piece.minutes}`;
}

export function FocusSlotLink({ slot }: { slot: FocusSlot }) {
  return <a className="focus-slot-link" href={focusHref(slot.day)}>
    <Clock3 size={19} aria-hidden="true" />
    <div><strong>{slot.title ?? 'Focus session'}</strong>
      <span className="date-line">{slot.time} · {slot.minutes} min · {slot.completed ? 'Completed' : slot.title ? 'Activity selected' : 'Choose an activity'}</span>
    </div>
    <ArrowRight size={17} aria-hidden="true" />
  </a>;
}

function ActivityForm({ suggested, onSave }: { suggested?: Entry; onSave: () => void }) {
  const [mode, setMode] = useState<'time' | 'steps'>(suggested && suggested.kind !== 'watch' ? 'steps' : 'time');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [total, setTotal] = useState(0);
  const [pieces, setPieces] = useState(20);
  const receipt = useRef<{ key: string; id: string }>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const title = text('title');
    const steps = text('steps').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!title) { setError('Enter an activity title.'); return; }
    if (mode === 'steps' && (!steps.length || steps.length > 120 || steps.some((step) => step.length > 200))) {
      setError('Enter up to 120 steps, each on its own line and under 200 characters.');
      return;
    }
    const value = { title, source_url: text('source') || null, ...(mode === 'time'
      ? { total_minutes: total, chunk_minutes: pieces }
      : { steps: steps.map((label) => ({ label, minutes: pieces })) }) };
    const key = JSON.stringify(value);
    if (receipt.current?.key !== key) receipt.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      await focusRpc<string>('create_activity', { ...value, request_id: receipt.current.id });
      onSave();
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  return <form className="form focus-form" onSubmit={submit}>
    <fieldset disabled={busy}>
      <label>Activity title<input name="title" defaultValue={suggested ? entryTitle(suggested) : ''} required maxLength={200} /></label>
      <label>Source link (optional)<input name="source" type="url" pattern="https://.+" maxLength={2000}
        defaultValue={suggested?.source_url ?? ''} /></label>
      <label>Split by<select value={mode} onChange={(event) => setMode(event.currentTarget.value as 'time' | 'steps')}>
        <option value="time">Time segments</option><option value="steps">Named steps</option>
      </select></label>
      <div className={mode === 'time' ? 'field-pair' : undefined}>
        {mode === 'time' && <label>Total minutes<input type="number" min={1} max={1440} required placeholder="e.g. 60" value={total || ''}
          onChange={(event) => setTotal(Number(event.currentTarget.value))} /></label>}
        <label>{mode === 'time' ? 'Minutes per piece' : 'Minutes per step'}<input type="number" min={1} max={180}
          required value={pieces || ''} onChange={(event) => setPieces(Number(event.currentTarget.value))} /></label>
      </div>
      {mode === 'steps' ? <label>Steps, one per line<textarea name="steps" required rows={4} maxLength={24000} /></label>
        : total > 0 && pieces > 0 && <p className="date-line">{Math.ceil(total / pieces)} {Math.ceil(total / pieces) === 1 ? 'piece' : 'pieces'}</p>}
      <button className="primary" type="submit">{busy ? 'Saving…' : 'Save activity'}</button>
    </fieldset>
    {error && <p className="feedback error" role="alert">{error}</p>}
  </form>;
}

function ScheduleForm({ day, today, slot, onSave }: { day: string; today: string; slot?: FocusSlot; onSave: (from: string, count: number) => void }) {
  const initial = day >= today ? day : today;
  const [from, setFrom] = useState(initial);
  const [through, setThrough] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const count = await focusRpc<number>('schedule', { from, through, time: form.get('time'), minutes: Number(form.get('minutes')) });
      onSave(from, count);
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  return <form className="form focus-form" onSubmit={submit}>
    <fieldset disabled={busy}>
      <div className="field-pair">
        <label>First day<input type="date" required min={today} value={from} onChange={(event) => {
          const value = event.currentTarget.value;
          setFrom(value);
          if (value > through) setThrough(value);
        }} /></label>
        <label>Last day<input type="date" required min={from} value={through} onChange={(event) => setThrough(event.currentTarget.value)} /></label>
      </div>
      <div className="field-pair">
        <label>Start time<input name="time" type="time" defaultValue={slot?.time ?? '19:00'} required /></label>
        <label>Duration (min)<input name="minutes" type="number" min={1} max={180} defaultValue={slot?.minutes ?? 30} required /></label>
      </div>
      <p className="date-line">One slot per day, in Bucharest time. Slots with a selected activity keep their existing time.</p>
      <button className="primary" type="submit">{busy ? 'Saving…' : 'Save calendar slots'}</button>
    </fieldset>
    {error && <p className="feedback error" role="alert">{error}</p>}
  </form>;
}

export function FocusPage({ active, today, suggested }: {
  active: Temporal.PlainDate; today: Temporal.PlainDate; suggested?: Entry;
}) {
  const day = active.toString();
  const todayKey = today.toString();
  const { data, error: loadError, reload } = useFocus(day, day, true);
  const slot = data?.slots[0];
  const activities = data?.activities ?? [];
  const [form, setForm] = useState<'activity' | 'schedule' | undefined>(suggested ? 'activity' : undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const choices = slot && !slot.completed ? activities.filter((activity) =>
    activity.next && activity.next.minutes <= slot.minutes && activity.id !== slot.activity_id) : [];

  async function act(action: string, details: object, message: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await focusRpc(action, { day, ...details });
      setNotice(message);
      reload();
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  return <>
    <a className="text-button back" href={`#calendar/${day}`}><ArrowLeft size={17} aria-hidden="true" /> Calendar</a>
    <header className="view-heading">
      <div><h1>Focus sessions</h1><p className="date-line">Reserve the time, then choose one small step on the day.</p></div>
      <div className="task-actions">
        <button className="secondary" type="button" aria-expanded={form === 'schedule'}
          onClick={() => setForm(form === 'schedule' ? undefined : 'schedule')}><Clock3 size={17} aria-hidden="true" /> Schedule time</button>
        <button className="primary" type="button" aria-expanded={form === 'activity'}
          onClick={() => setForm(form === 'activity' ? undefined : 'activity')}><Plus size={18} aria-hidden="true" /> Add activity</button>
      </div>
    </header>
    {loadError && <p className="feedback error" role="alert">{loadError} <button className="text-button" type="button" onClick={reload}>Retry</button></p>}
    {error && <p className="feedback error" role="alert">{error}</p>}
    {notice && <p className="feedback" role="status">{notice}</p>}
    {form && <section className="panel focus-editor">
      <h2>{form === 'activity' ? 'Add an activity' : 'Schedule daily time'}</h2>
      {form === 'activity' ? <ActivityForm suggested={suggested} onSave={() => {
        setForm(undefined); setNotice('Activity added. Its first piece is ready.'); reload();
      }} /> : <ScheduleForm day={day} today={todayKey} slot={slot} onSave={(from, count) => {
        setForm(undefined);
        if (from !== day) location.hash = focusHref(from);
        else { setNotice(count ? 'Calendar slots saved.' : 'The selected slots already have an activity.'); reload(); }
      }} />}
    </section>}
    <div className="focus-layout">
      <section className="panel focus-day" aria-label="Day’s focus session">
        <div className="section-head">
          <h2>{dateLabel(day, { weekday: 'short', day: 'numeric', month: 'short' })}</h2>
          <div className="task-actions">
            <a className="icon-btn" href={focusHref(active.subtract({ days: 1 }).toString())} aria-label="Previous day"><ArrowLeft size={17} aria-hidden="true" /></a>
            <a className="icon-btn" href={focusHref(active.add({ days: 1 }).toString())} aria-label="Next day"><ArrowRight size={17} aria-hidden="true" /></a>
          </div>
        </div>
        {!data && !loadError && <p className="empty" role="status">Loading focus sessions…</p>}
        {data && !slot && <p className="empty">No focus slot on this day.</p>}
        {slot && <>
          <p className="focus-slot-meta"><Clock3 size={17} aria-hidden="true" /> {slot.time} · {slot.minutes} min</p>
          {slot.piece && <div className="focus-selection">
            <div className="section-head"><h3>{slot.title}</h3>
              {slot.completed && <span className="focus-complete"><Check size={16} aria-hidden="true" /> Completed</span>}</div>
            <p className="date-line">{pieceLabel(slot.piece)} · {slot.piece.minutes} min</p>
            <div className="task-actions">
              {slot.source_url && <a className="secondary" href={slot.source_url} target="_blank" rel="noreferrer">Open source <ExternalLink size={15} aria-hidden="true" /></a>}
              {!slot.completed && <>
                <button className="primary" type="button" disabled={busy} onClick={() => void act('complete',
                  { activity_id: slot.activity_id, position: slot.piece?.position }, 'Piece completed. Progress saved.')}>Mark complete</button>
                <button className="text-button" type="button" disabled={busy} onClick={() => void act('clear', {}, 'Selection cleared.')}>Clear choice</button>
              </>}
            </div>
          </div>}
          {!slot.completed && (day > todayKey ? <p className="empty">Choose an activity when this day arrives.</p>
            : choices.length ? <div className="focus-choices">
              <h3>{slot.activity_id ? 'Switch to another activity' : 'Choose an activity'}</h3>
              <ul className="entries">{choices.map((activity) => <li key={activity.id}>
                <button type="button" className="focus-choice secondary" disabled={busy} onClick={() => void act('choose',
                  { activity_id: activity.id, position: activity.next?.position }, 'Activity selected.')}>
                  <span><strong>{activity.title}</strong><small>{activity.next && pieceLabel(activity.next)} · {activity.next?.minutes} min</small></span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </li>)}</ul>
            </div> : !slot.activity_id && <p className="empty">No available piece fits this slot. Add an activity or schedule more time.</p>)}
        </>}
      </section>
      <section className="panel" aria-label="Activity progress">
        <h2>Activities</h2>
        {data && (activities.length ? <ul className="entries focus-activities">{activities.map((activity) => <li key={activity.id}>
          <div><strong>{activity.title}</strong><span className="date-line">{activity.done} of {activity.total}</span></div>
          <progress max={activity.total} value={activity.done} aria-label={`Progress for ${activity.title}`} />
          {activity.next && <p className="date-line">Next · {pieceLabel(activity.next)} · {activity.next.minutes} min</p>}
        </li>)}</ul> : <p className="empty">Add an activity to build your list.</p>)}
      </section>
    </div>
  </>;
}
