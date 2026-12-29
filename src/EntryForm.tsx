import { useRef, useState, type FormEvent } from 'react';
import { asInput, domainLabel, entryNotes, entryTitle, kinds, localStart, searchText, storyPoints, today, type Domain, type Draft, type Entry, type Kind, type TaskRelation } from './model';

export type FormOptions = {
  entry?: Entry; kind?: Kind; domain?: string; day?: string; focusReason?: boolean;
  followUp?: { parent: Entry; relation: TaskRelation; complete: boolean };
};

export function EntryForm({ options, domains, entries, onSave }: {
  options: FormOptions; domains: Domain[]; entries: Entry[]; onSave: (draft: Draft) => Promise<void>;
}) {
  const { entry, followUp } = options;
  const initialTitle = entry ? entryTitle(entry) : undefined;
  const initialNotes = entry ? entryNotes(entry) : null;
  const [kind, setKind] = useState<Kind>(options.kind ?? entry?.kind ?? 'task');
  const [due, setDue] = useState(entry?.day ?? options.day ?? '');
  const [noDeadline, setNoDeadline] = useState(!due);
  const postponing = kind === 'task' && entry?.kind === 'task' && !entry.done && !!entry.day &&
    (noDeadline || due > entry.day);
  const [reminder, setReminder] = useState(entry?.kind !== 'event' || entry.reminder_minutes !== null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [prerequisites, setPrerequisites] = useState(entry?.depends_on ?? []);
  const [taskSearch, setTaskSearch] = useState('');
  const fixedParent = followUp?.relation === 'next' ? followUp.parent.id : entry?.task_relation === 'next' ? entry.task_parent_id : undefined;
  const candidates = entries.filter((item) => item.kind === 'task' && item.id !== entry?.id && item.id !== fixedParent &&
    searchText(item.title).includes(searchText(taskSearch)));
  const last = useRef<{ data: string; id: string }>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const title = text('title');
    if (!title) return setError('Enter a title.');
    const notes = text('notes') || null;
    const draft: Omit<Draft, 'request_id'> = {
      id: entry?.id, kind, title: entry && title === initialTitle ? entry.title : title,
      notes: entry && notes === initialNotes ? entry.notes : notes, domain_id: text('domain') || null,
    };
    if (kind === 'checkin') draft.day = text('day') || null;
    if (kind === 'task') {
      draft.day = noDeadline ? null : due;
      draft.task_urgent = form.has('urgent');
      if (postponing) {
        const reason = text('postponement-reason');
        if (!reason) return setError('Enter why you’re changing the deadline.');
        draft.postponement_reason = reason;
      }
      draft.task_points = text('points') ? Number(text('points')) : null;
      draft.task_reason = text('reason') || null;
      draft.depends_on = prerequisites.filter((id) => id !== fixedParent);
      if (followUp) {
        draft.task_parent_id = followUp.parent.id;
        draft.task_relation = followUp.relation;
        if (followUp.complete) draft.complete_parent = true;
      }
    }
    if (kind === 'checkin') draft.value = text('value') ? Number(text('value')) : null;
    if (kind === 'inbox' && !entry?.original_text) draft.original_text = String(form.get('original') ?? '');
    if (kind === 'watch' || kind === 'event') draft.source_url = text('source') || null;
    if (kind === 'event') {
      try {
        const input = text('start');
        draft.starts_at = entry?.starts_at && asInput(entry.starts_at) === input ? entry.starts_at : localStart(input);
      } catch {
        return setError('This time is invalid or ambiguous in Bucharest. Choose another time.');
      }
      draft.reminder_minutes = reminder ? Number(text('minutes')) : null;
    }
    const data = JSON.stringify(draft);
    if (last.current?.data !== data) last.current = { data, id: crypto.randomUUID() };
    setBusy(true);
    try {
      await onSave({ ...draft, request_id: last.current.id });
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <form className="form" onSubmit={submit}>
    <fieldset disabled={busy}>
      <div className="field"><label htmlFor="entry-kind">Type</label>
        <select id="entry-kind" value={kind} onChange={(event) => setKind(event.target.value as Kind)} disabled={!!followUp || !!entry?.tracking_key || !!entry?.goal_key}>
          {Object.entries(kinds).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
        </select>
      </div>
      <label>Title<input data-initial-focus={!options.focusReason ? true : undefined} name="title" defaultValue={initialTitle} maxLength={200} required /></label>
      {kind !== 'inbox' && <div className="field"><label htmlFor="entry-domain">Area</label>
        <select id="entry-domain" name="domain" defaultValue={options.domain ?? entry?.domain_id ?? ''}
          required={kind === 'resolution' || kind === 'checkin'}>
          <option value="">Select an area</option>
          {domains.map((domain) => <option value={domain.id} key={domain.id}>{domainLabel(domain)}</option>)}
        </select>
      </div>}
      {kind === 'task' && <>
        <label className="inline-field"><input type="checkbox" checked={noDeadline}
          onChange={(event) => setNoDeadline(event.currentTarget.checked)} /> No deadline</label>
        {!noDeadline && <label>Due date<input type="date" value={due} required
          onChange={(event) => setDue(event.currentTarget.value)} /></label>}
        <label className="inline-field"><input type="checkbox" name="urgent" defaultChecked={entry?.task_urgent} /> Mark as urgent</label>
      </>}
      {postponing && <label>Reason for postponing<textarea name="postponement-reason" maxLength={2000}
        required rows={2} defaultValue={entry?.task_reason ?? ''} /></label>}
      {kind === 'event' && <>
        <label>Start date and time (Bucharest)<input name="start" type="datetime-local" required
          defaultValue={entry?.starts_at ? asInput(entry.starts_at) : options.day ? options.day + 'T18:00' : ''} /></label>
        <label className="inline-field"><input type="checkbox" checked={reminder} onChange={(event) => setReminder(event.target.checked)} /> Enable reminder</label>
        {reminder && <label>Minutes before start
          <input name="minutes" type="number" min="0" max="10080" defaultValue={entry?.reminder_minutes ?? 30} required />
        </label>}
      </>}
      {kind === 'checkin' && <div className="field-pair">
        <label>Date<input name="day" type="date" required defaultValue={entry?.day ?? today().toString()} /></label>
        <label>Value<input name="value" type="number" step="any" min="-1000000" max="1000000" defaultValue={entry?.value ?? ''} /></label>
      </div>}
      {(kind === 'event' || kind === 'watch') && <label>Source URL
        <input name="source" type="url" pattern="https://.+" maxLength={2000} defaultValue={entry?.source_url ?? ''} required={!!entry?.tracking_key} />
      </label>}
      {kind === 'inbox' && !entry?.original_text && <label>Original text<textarea name="original" required maxLength={8000} /></label>}
      <label>Notes<textarea name="notes" maxLength={8000} defaultValue={initialNotes ?? ''} rows={3} /></label>
      {kind === 'task' && <>
        {followUp && <p className="feedback">{followUp.relation === 'next' ? 'Next step after' : 'Subtask of'} <strong>{followUp.parent.title}</strong>.
          {followUp.complete && ' Saving also completes the parent task.'}</p>}
        <label>Story points<select name="points" defaultValue={entry?.task_points ?? ''}>
          <option value="">Unestimated</option>
          {storyPoints.map((points) => <option value={points} key={points}>{points}</option>)}
        </select></label>
        <label>Why is it still open?<textarea data-initial-focus={options.focusReason ? true : undefined} name="reason" maxLength={2000} defaultValue={entry?.task_reason ?? ''} rows={2} /></label>
        <details className="prerequisites-form">
          <summary>Prerequisites ({new Set([...prerequisites, ...(fixedParent ? [fixedParent] : [])]).size})</summary>
          {fixedParent && <p className="date-line">Required next step after {entries.find((item) => item.id === fixedParent)?.title ?? 'the parent task'}.</p>}
          <label>Find a prerequisite<input type="search" value={taskSearch} onChange={(event) => setTaskSearch(event.target.value)} /></label>
          <div className="prerequisite-options">
            {candidates.length ? candidates.map((item) => <label className="inline-field" key={item.id}>
              <input type="checkbox" checked={prerequisites.includes(item.id)} onChange={(event) => {
                const checked = event.currentTarget.checked;
                setPrerequisites((current) => checked ? [...current, item.id] : current.filter((id) => id !== item.id));
              }} />
              <span>{item.title}{item.done && <small> · Done</small>}</span>
            </label>) : <p className="empty">No matching tasks.</p>}
          </div>
        </details>
      </>}

    </fieldset>
    {error && <p className="feedback error" role="alert">{error}</p>}
    <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
  </form>;
}
