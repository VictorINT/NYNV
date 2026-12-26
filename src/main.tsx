import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { Bell, ChevronLeft, CircleAlert, CircleUserRound, LogOut, Plus, Search, X } from 'lucide-react';
import { addDomain, client, login, markGoal, pushSupported, save, setPush, snapshot, vapidKey } from './api';
import { EntryForm, type FormOptions } from './EntryForm';
import { Calendar, Collection, Domains, Today, calendarDate, navigation } from './views';
import { HealthDashboard } from './HealthDashboard';
import { StartupIdeas } from './StartupIdeas';
import { dateLabel, domainLabel, entryNotes, entryTitle, kinds, locale, timeLabel, today, type Entry, type Goal, type Snapshot } from './model';
import { entryReturn, openEntry } from './navigation';
import './style.css';

const readRoute = () => window.location.hash.slice(1).split('/');
const areaSections = [
  { path: 'health', label: 'Health' }, { path: 'work', label: 'Work' }, { path: 'education', label: 'Education' },
] as const;
const dateTime = (instant: string) => timeLabel(instant, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const authError = () => new URLSearchParams(location.search).has('error') || new URLSearchParams(location.hash.slice(1)).has('error');

function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    const at = location.hash;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    const viewport = window.visualViewport;
    const fitKeyboard = () => {
      if (!dialog || !viewport) return;
      dialog.toggleAttribute('data-keyboard', window.innerHeight - viewport.height > 100 && viewport.scale === 1);
      dialog.style.setProperty('--keyboard-top', `${viewport.offsetTop}px`);
      dialog.style.setProperty('--keyboard-height', `${viewport.height}px`);
    };
    fitKeyboard();
    viewport?.addEventListener('resize', fitKeyboard);
    viewport?.addEventListener('scroll', fitKeyboard);
    return () => {
      viewport?.removeEventListener('resize', fitKeyboard);
      viewport?.removeEventListener('scroll', fitKeyboard);
      dialog?.close();
      if (location.hash === at && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="dialog-head"><h2 id="dialog-title">{title}</h2><button className="icon-btn" type="button" aria-label="Close" onClick={close}><X size={21} /></button></div>
    {children}
  </dialog>;
}

function DomainForm({ onSave }: { onSave: (name: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name')).trim();
    if (!name) return setError('Enter an area name.');
    setBusy(true);
    setError('');
    try { await onSave(name); }
    catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }
  return <form className="form" onSubmit={submit}>
    <label>Name<input name="name" data-initial-focus maxLength={100} required disabled={busy} /></label>
    {error && <p className="feedback error" role="alert">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Add area'}</button>
  </form>;
}

function PushPanel({ close }: { close: () => void }) {
  const [enabled, setEnabled] = useState(() => localStorage.getItem('organizer-push') === 'true');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const available = !!vapidKey && pushSupported();
  useEffect(() => {
    if (!available) return;
    let mounted = true;
    navigator.serviceWorker.getRegistration('./sw.js').then(async (registration) => {
      const current = await registration?.pushManager.getSubscription();
      if (mounted && (!current || Notification.permission !== 'granted')) setEnabled(false);
    }).catch(() => { if (mounted) setEnabled(false); });
    return () => { mounted = false; };
  }, [available]);
  return <Dialog title="Notifications" close={close}>
    <div className="form">
      <p>Get reminders on this device even when the organizer is closed.</p>
      <p>On iPhone, open the site in Safari, add it to your Home Screen, then enable notifications from the installed app.</p>
      {available ? <button className="primary" disabled={busy} onClick={async () => {
        setBusy(true); setMessage('');
        try {
          await setPush(!enabled);
          setEnabled(!enabled);
          setMessage(enabled ? 'Notifications turned off.' : 'Notifications turned on.');
        } catch (problem) { setMessage((problem as Error).message); }
        finally { setBusy(false); }
      }}>{busy ? 'Updating…' : enabled ? 'Turn off notifications' : 'Turn on notifications'}</button>
        : <p className="feedback">Notifications are unavailable on this device.</p>}
      <p role="status">{message}</p>
    </div>
  </Dialog>;
}

function AccountPanel({ close }: { close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function signOut() {
    setBusy(true);
    setError('');
    try {
      if (localStorage.getItem('organizer-push') === 'true') await setPush(false);
      const { error } = await client!.auth.signOut({ scope: 'local' });
      if (error) throw new Error('Could not sign out. Try again.');
      close();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <Dialog title="Account" close={close}>
    <button className="secondary" type="button" disabled={busy} onClick={signOut}>
      <LogOut size={18} />{busy ? 'Signing out…' : 'Sign out'}
    </button>
    {error && <p className="feedback error" role="alert">{error}</p>}
  </Dialog>;
}

function EntryDetail({ entry, data, onEdit }: { entry: Entry | undefined; data: Snapshot; onEdit: () => void }) {
  const domain = data.domains.find((candidate) => candidate.id === entry?.domain_id);
  const back = entry?.kind === 'event' ? 'calendar' : entry?.kind === 'watch' ? 'de-vazut' :
    entry?.kind === 'inbox' ? 'inbox' : domain ? `domenii/${domain.id}` : 'azi';
  const from = entryReturn();
  return <>
    <a className="text-button back" href={from ?? `#${back}`} onClick={(event) => {
      if (!from || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.back();
    }}><ChevronLeft size={17} /> Back</a>
    {entry ? <>
      <header className="view-heading detail-heading"><div><p className="date-line">{kinds[entry.kind]}{domain ? ` · ${domainLabel(domain)}` : ''}</p>
        <h1>{entryTitle(entry)}</h1></div>
        {!(entry.kind === 'checkin' && entry.goal_key) && <button className="secondary" onClick={onEdit}>
          {entry.kind === 'inbox' ? 'Edit or move' : 'Edit'}
        </button>}
      </header>
      <section className="panel detail-body">
        <dl>
          {entry.day && <div><dt>{entry.kind === 'task' ? 'Due date' : 'Date'}</dt><dd>{dateLabel(entry.day)}</dd></div>}
          {entry.starts_at && <div><dt>Starts</dt><dd>{dateTime(entry.starts_at)} · Bucharest</dd></div>}
          {entry.kind === 'event' &&
            <div><dt>Reminder</dt><dd>{entry.reminder_at ? dateTime(entry.reminder_at) + ` (${entry.reminder_minutes} min before)` : 'Off'}</dd></div>}
          {entry.kind === 'task' && <div><dt>Status</dt><dd>{entry.done ? 'Done' : 'To do'}</dd></div>}
          {entry.value !== null && <div><dt>Value</dt><dd>{entry.value.toLocaleString(locale)}</dd></div>}
          {entry.source_url && <div><dt>Source</dt><dd><a href={entry.source_url} target="_blank" rel="noreferrer">Open source</a></dd></div>}
          {entry.notes && <div><dt>Notes</dt><dd>{entryNotes(entry)}</dd></div>}
          {entry.original_text && <div><dt>Original text</dt><dd>{entry.original_text}</dd></div>}
        </dl>
        {!entry.day && !entry.starts_at && entry.kind !== 'task' && entry.value === null &&
          !entry.source_url && !entry.notes && !entry.original_text && <p className="empty">No details yet.</p>}
      </section>
    </> : <h1>Entry not found</h1>}
  </>;
}

function App() {
  const [session, setSession] = useState<Session | null | undefined>(client ? undefined : null);
  const [route, setRoute] = useState(readRoute);
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState(authError() ? 'Could not sign in with this Google account.' : '');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState<FormOptions | 'domain' | 'push' | 'account' | null>(null);
  const [query, setQuery] = useState('');
  const [date, setDate] = useState(today);
  const fetchId = useRef(0);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const listener = () => {
      setRoute(readRoute());
      window.scrollTo(0, 0);
      if (location.hash !== '#cauta') mainRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener('hashchange', listener);
    const tick = window.setInterval(() => setDate(today()), 30_000);
    const subscription = client?.auth.onAuthStateChange((_event, current) => setSession(current)).data.subscription;
    return () => {
      window.removeEventListener('hashchange', listener);
      window.clearInterval(tick);
      subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    const back = sessionStorage.getItem('organizer-return');
    if (back) {
      sessionStorage.removeItem('organizer-return');
      location.hash = back;
    }
  }, [session?.user.id]);

  async function refresh() {
    const id = ++fetchId.current;
    try {
      const result = await snapshot();
      if (id === fetchId.current) { setData(result); setError(''); }
    } catch (problem) {
      if (id === fetchId.current) setError((problem as Error).message);
    }
  }

  useEffect(() => {
    if (!session) {
      fetchId.current++;
      setData(null);
      return;
    }
    void refresh();
    const visible = () => {
      if (document.visibilityState === 'visible') { setDate(today()); void refresh(); }
    };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [session?.user.id]);

  const attempt = async (action: () => Promise<unknown>) => {
    try { await action(); await refresh(); }
    catch (problem) { setError((problem as Error).message); }
  };

  if (!session) return <div className="login">
    <main className="login-card">
      <div className="brand"><span className="brand-mark">2027</span></div>
      <div className="login-content">
        <h1>Personal organizer</h1>
        {session === undefined ? <p role="status">Checking your session…</p> : <button className="primary" disabled={!client}
          onClick={() => login().catch((problem: Error) => setError(problem.message))}>Continue with Google</button>}
        {!client && <p className="feedback">Supabase connection is not configured.</p>}
        {error && <p className="feedback error" role="alert">{error}</p>}
      </div>
    </main>
  </div>;

  const page = navigation.some(({ path }) => path === route[0]) || route[0] === 'cauta' || route[0] === 'intrare'
    ? route[0] : 'azi';
  const selected = route[1] || '';
  const onAdd = (options?: FormOptions) => setModal(options ?? {});
  const areaSection = areaSections.find(({ path }) => path === selected);
  const placeholderArea = areaSection && areaSection.path !== 'health' ? areaSection : undefined;
  const domain = data?.domains.find(({ id }) => id === selected)
    ?? data?.domains.find(({ key }) => key === 'sport') ?? data?.domains[0];
  const healthArea = page === 'domenii' && !placeholderArea && (domain?.key === 'sport' || !domain);
  const addOptions: FormOptions = page === 'azi' ? { kind: 'task', day: date.toString() }
    : page === 'calendar' ? { kind: 'event', day: calendarDate(selected, date).toString() }
    : page === 'inbox' ? { kind: 'inbox' }
    : page === 'de-vazut' ? { kind: 'watch' }
    : page === 'domenii' && !placeholderArea ? { domain: domain?.id }
    : {};
  const onToggle = (entry: Entry) => attempt(() => save({ request_id: crypto.randomUUID(), id: entry.id, done: !entry.done }));
  const onGoal = (goal: Goal, updated: number) => attempt(() => markGoal(goal, updated));
  const props = data && { data, date, onAdd, onToggle, onGoal };
  const entry = data?.entries.find((item) => item.id === selected);
  const close = () => setModal(null);
  return <div className={page === 'domenii' ? 'shell with-area-nav' : 'shell'}>
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">2027</span><span className="brand-name">Personal organizer</span></div>
      <nav className="nav" aria-label="Main navigation">
        {navigation.map(({ path, name, icon: Icon, ...item }) => <div className="nav-item" key={path}>
          <a href={`#${path}`} aria-label={name} aria-current={page === path ? (path === 'domenii' ? 'location' : 'page') : undefined}><Icon size={18} aria-hidden="true" /><span>{'shortName' in item ? <><span className="nav-full">{name}</span><span className="nav-short" aria-hidden="true">{item.shortName}</span></> : name}</span></a>
          {path === 'domenii' && page === path && <div className="area-subnav" role="group" aria-label="Areas">
            {areaSections.map(({ path: section, label }) => <a key={section} href={`#domenii/${section}`}
              aria-current={section === (placeholderArea?.path ?? (healthArea ? 'health' : '')) ? 'page' : undefined}>{label}</a>)}
          </div>}
        </div>)}
      </nav>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="mobile-brand" aria-hidden="true">2027</div>
        <a className="search-link icon-btn" href="#cauta" aria-label="Search"><Search size={19} /><span>Search</span></a>
        <div className="topbar-actions">
          <button className="icon-btn" onClick={() => setModal('push')} aria-label="Notifications"><Bell size={20} /></button>
          <button className="icon-btn" type="button" onClick={() => setModal('account')} aria-label="Account"><CircleUserRound size={20} /></button>
          <button className="primary add" disabled={!data} onClick={() => onAdd(addOptions)}><Plus size={19} /> Add</button>
        </div>
      </header>
      <main className="main" ref={mainRef} tabIndex={-1}>
        {error && <div className="feedback error page-error" role="alert"><CircleAlert size={18} aria-hidden="true" /><span>{error}</span><button className="secondary" onClick={refresh}>Retry</button></div>}
        <p className="sr-only" role="status">{notice}</p>
        {!data && !error && page !== 'startups' && <div className="loading-view" role="status">
          <span className="sr-only">Loading your organizer…</span>
          <div className="loading-heading" aria-hidden="true" />
          <div className="loading-body" aria-hidden="true"><i /><i /><i /></div>
        </div>}
        {page === 'startups' && <StartupIdeas key={selected} id={selected} documentIndex={route[2]} />}
        {props && page !== 'startups' && <>
          {page === 'domenii' ? placeholderArea ? <>
            <header className="view-heading"><h1>{placeholderArea.label}</h1></header>
            <section className="panel"><p className="empty">This area is empty for now.</p></section>
          </> : <Domains {...props} selected={selected} newDomain={() => setModal('domain')}
            summary={healthArea ? <HealthDashboard /> : undefined} />
            : page === 'calendar' ? <Calendar {...props} selected={selected} />
            : page === 'inbox' ? <Collection title="Inbox" entries={data.entries.filter((item) => item.kind === 'inbox')} onToggle={onToggle} />
            : page === 'de-vazut' ? <Collection title="Watchlist" entries={data.entries.filter((item) => item.kind === 'watch')} onToggle={onToggle} />
            : page === 'cauta' ? <Collection title="Search" entries={data.entries} onToggle={onToggle} query={query} onQuery={setQuery} />
            : page === 'intrare' ? <EntryDetail entry={entry} data={data} onEdit={() => entry && onAdd({ entry })} />
            : <Today {...props} />}
        </>}
      </main>
    </div>
    {modal === 'push' && <PushPanel close={close} />}
    {modal === 'account' && <AccountPanel close={close} />}
    {modal === 'domain' && <Dialog title="New area" close={close}>
      <DomainForm onSave={async (name) => {
        const created = await addDomain(name);
        setNotice(`Area added: ${name}`);
        close(); location.hash = `domenii/${created.id}`; await refresh();
      }} />
    </Dialog>}
    {modal && typeof modal === 'object' && data && <Dialog title={modal.entry ? 'Edit entry' : 'Add entry'} close={close}>
      <EntryForm options={modal} domains={data.domains} onSave={async (draft) => {
        const saved = await save(draft);
        setData((current) => current && {
          ...current,
          entries: current.entries.some((item) => item.id === saved.id)
            ? current.entries.map((item) => item.id === saved.id ? saved : item)
            : [saved, ...current.entries],
        });
        setNotice(`Saved: ${entryTitle(saved)}`);
        close();
        openEntry(saved.id);
        await refresh();
      }} />
    </Dialog>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
