import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, LockKeyhole, Plus } from 'lucide-react';
import { deleteJournalEntry, journalEntries, journalPageSize, RecoveryLocked, saveJournalEntry, type JournalEntry } from './api';
import { dateLabel } from './model';
import { PrivateAccess } from './PrivateAccess';

const journalRoute = '#domenii/journal';

export function Journal({ today, privateJournal }: { today: string; privateJournal: boolean }) {
  return <>
    <header className="view-heading">
      <div><h1>Journal</h1><p className="date-line">Visible to your signed-in account.</p></div>
      <nav className="tabs journal-tabs" aria-label="Journals">
        <a href={journalRoute} aria-current={privateJournal ? undefined : 'page'}><BookOpen size={16} aria-hidden="true" /> Public</a>
        <a href={`${journalRoute}/private`} aria-current={privateJournal ? 'page' : undefined}><LockKeyhole size={16} aria-hidden="true" /> Private</a>
      </nav>
    </header>
    {privateJournal
      ? <PrivateAccess title="Private journal" showHeading={false}>
        {(token, lock) => <JournalEntries today={today} token={token} onLock={lock} />}
      </PrivateAccess>
      : <JournalEntries today={today} />}
  </>;
}

function JournalEntries({ today, token, onLock }: { today: string; token?: string; onLock?: () => void }) {
  const [page, setPage] = useState(0);
  const [request, setRequest] = useState(0);
  const [loaded, setLoaded] = useState<{ page: number; entries: JournalEntry[] }>();
  const entries = loaded?.page === page ? loaded.entries : undefined;
  const [editing, setEditing] = useState<JournalEntry | 'new'>();
  const [remove, setRemove] = useState<JournalEntry>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const newId = useRef<string>();

  useEffect(() => {
    let active = true;
    setError('');
    journalEntries(page, token).then((rows) => {
      if (!active) return;
      if (page > 0 && rows.length === 0) setPage(page - 1);
      else setLoaded({ page, entries: rows });
    }).catch((problem: Error) => {
      if (!active) return;
      if (problem instanceof RecoveryLocked) onLock?.();
      else setError(problem.message);
    });
    return () => { active = false; };
  }, [page, request, token, onLock]);

  async function write(save: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await save(); }
    catch (problem) {
      if (problem instanceof RecoveryLocked) onLock?.();
      else setError((problem as Error).message);
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const original = typeof editing === 'object' ? editing : undefined;
    const title = String(fields.get('title') ?? '').trim();
    const body = String(fields.get('body') ?? '');
    if (!title || !body.trim()) { setError('Enter a title and some journal text.'); return; }
    newId.current ??= crypto.randomUUID();
    const saved = { id: original?.id ?? newId.current, updated_at: original?.updated_at,
      day: String(fields.get('day') ?? ''), title, body };
    void write(async () => {
      await saveJournalEntry(saved, token);
      setEditing(undefined);
      setNotice('Journal entry saved.');
      if (!original) setPage(0);
      setRequest((value) => value + 1);
    });
  }

  function selectPage(next: number) {
    setRemove(undefined);
    setPage(next);
  }

  return <section className="journal-list" aria-label={token ? 'Private journal entries' : 'Public journal entries'}>
    <div className="section-head journal-actions">
      <h2>{token ? 'Private journal' : 'Public journal'}</h2>
      <div className="task-actions">
        {onLock && <button className="secondary" type="button" onClick={onLock}><LockKeyhole size={16} aria-hidden="true" /> Lock</button>}
        <button className="primary" type="button" disabled={busy || !!editing || !!remove} onClick={() => {
          newId.current = undefined; setError(''); setEditing('new');
        }}><Plus size={18} aria-hidden="true" /> New entry</button>
      </div>
    </div>
    <p className="sr-only" role="status">{notice}</p>
    {error && <div className="feedback error page-error" role="alert">
      <span>{error}</span>
      <button className="secondary" disabled={busy} onClick={() => {
        setEditing(undefined); setRemove(undefined); setRequest((value) => value + 1);
      }}>{editing ? 'Discard edits & reload' : 'Reload'}</button>
    </div>}
    {editing && <form className="form panel journal-form" onSubmit={submit}>
      <h3>{editing === 'new' ? 'New entry' : 'Edit entry'}</h3>
      <label>Date<input type="date" name="day" required defaultValue={editing === 'new' ? today : editing.day}
        min="1900-01-01" max="2200-12-31" disabled={busy} /></label>
      <label>Title<input name="title" autoFocus maxLength={120} required defaultValue={editing === 'new' ? '' : editing.title} disabled={busy} /></label>
      <label>Entry<textarea name="body" maxLength={20000} rows={8} required defaultValue={editing === 'new' ? '' : editing.body} disabled={busy} /></label>
      {token && <p className="date-line">Save before switching windows. Locking closes the editor.</p>}
      <div className="task-actions">
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save entry'}</button>
        <button className="secondary" type="button" disabled={busy} onClick={() => { setEditing(undefined); setError(''); }}>Cancel</button>
      </div>
    </form>}
    {!entries && !error && <p className="empty" role="status">Loading journal…</p>}
    {entries?.length === 0 && !editing && <p className="panel empty">No journal entries yet.</p>}
    {entries?.slice(0, journalPageSize).map((entry) => <details className="panel journal-entry" key={entry.id}>
      <summary><span className="journal-title">{entry.title}</span><time dateTime={entry.day}>
        {dateLabel(entry.day, { day: 'numeric', month: 'short', year: 'numeric' })}
      </time></summary>
      <p className="journal-body">{entry.body}</p>
      {remove?.id === entry.id ? <div className="journal-confirm">
        <p>Delete this entry?</p>
        <div className="task-actions">
          <button className="secondary" disabled={busy} onClick={() => void write(async () => {
            await deleteJournalEntry(remove, token);
            setRemove(undefined);
            setNotice('Journal entry deleted.');
            setRequest((value) => value + 1);
          })}>Delete entry</button>
          <button className="text-button" disabled={busy} onClick={() => setRemove(undefined)}>Cancel</button>
        </div>
      </div> : <div className="task-actions">
        <button className="secondary" disabled={busy || !!editing || !!remove} onClick={() => {
          setError(''); setEditing(entry);
        }}>Edit</button>
        <button className="text-button journal-delete" disabled={busy || !!editing || !!remove} onClick={() => setRemove(entry)}>Delete</button>
      </div>}
    </details>)}
    {entries && (page > 0 || entries.length > journalPageSize) && <nav className="watchlist-pagination" aria-label="Journal pages">
      <button className="secondary" type="button" disabled={page === 0 || busy || !!editing || !!remove} onClick={() => selectPage(page - 1)}>
        <ChevronLeft size={17} aria-hidden="true" /> Previous
      </button>
      <span role="status">Page {page + 1}</span>
      <button className="secondary" type="button" disabled={entries.length <= journalPageSize || busy || !!editing || !!remove} onClick={() => selectPage(page + 1)}>
        Next <ChevronRight size={17} aria-hidden="true" />
      </button>
    </nav>}
  </section>;
}
