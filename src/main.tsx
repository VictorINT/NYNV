import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { Bell, ChevronDown, ChevronLeft, CircleAlert, CircleUserRound, Layers3, LogOut, Plus, Search, X } from 'lucide-react';
import { addDomain, client, login, markGoal, organizerOnboarding, preparePush, pushSupported, save, setPush, snapshot, vapidKey } from './api';
import { EntryForm, type FormOptions } from './EntryForm';
import { Calendar, Collection, Domains, Today, calendarDate, navigation } from './views';
import { HealthDashboard } from './HealthDashboard';
import { Watchlist } from './Watchlist';
import { Recovery } from './Recovery';
import { Journal } from './Journal';
import { Tasks, TaskDetails } from './Tasks';
import { WeeklyReview } from './WeeklyReview';
import { YearOverview } from './YearOverview';
import { SharedRooms } from './SharedRooms';
import { FocusPage } from './FocusSessions';
import { calendarEventHref, dateLabel, domainLabel, entryNotes, entryTitle, kinds, locale, sportLabels, sportOf, timeLabel, today, weekOf, type Entry, type Goal, type Snapshot, type TaskRelation } from './model';
import { entryHref, entryReturn, openEntry } from './navigation';
import './style.css';

const StartupIdeas = lazy(() => import('./StartupIdeas').then(({ StartupIdeas }) => ({ default: StartupIdeas })));

const readRoute = () => window.location.hash.slice(1).split('/');
const areaSections = [
  { path: 'health', label: 'Health' }, { path: 'work', label: 'Work' }, { path: 'education', label: 'Education' },
  { path: 'recovery', label: 'Recovery' }, { path: 'journal', label: 'Journal' },
  { path: 'rooms', label: 'Shared rooms' },
] as const;
const dateTime = (instant: string) => timeLabel(instant, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const authError = () => new URLSearchParams(location.search).has('error') || new URLSearchParams(location.hash.slice(1)).has('error');

function AreasMenu({ current, selected }: { current: boolean; selected: string }) {
  const [expanded, setExpanded] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!expanded) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setExpanded(false);
    };
    const close = () => setExpanded(false);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    window.addEventListener('hashchange', close);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      window.removeEventListener('hashchange', close);
    };
  }, [expanded]);

  return <div className="areas-menu" ref={container} onKeyDown={(event) => {
    if (event.key !== 'Escape' || !expanded) return;
    event.preventDefault();
    setExpanded(false);
    button.current?.focus();
  }}>
    <button className="nav-control" type="button" ref={button} aria-expanded={expanded}
      aria-controls="area-categories" aria-current={current ? 'location' : undefined}
      onClick={() => setExpanded((open) => !open)}>
      <Layers3 className="nav-icon" size={20} aria-hidden="true" />
      <span>Areas</span><ChevronDown className="area-chevron" size={15} aria-hidden="true" />
    </button>
    <div className="area-popover" id="area-categories" role="group" aria-label="Area categories" hidden={!expanded}>
      {areaSections.map(({ path, label }) => <a key={path} href={`#domenii/${path}`}
        aria-current={selected === path ? 'page' : undefined}
        onClick={(event) => {
          if (location.hash === event.currentTarget.hash) button.current?.focus();
          setExpanded(false);
        }}>{label}</a>)}
    </div>
  </div>;
}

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
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [worker, setWorker] = useState<ServiceWorkerRegistration | null>(null);
  const [setupAttempt, setSetupAttempt] = useState(0);
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone;
  const needsInstallation = appleMobile && !installed;
  const available = !!vapidKey && !needsInstallation && pushSupported();
  useEffect(() => {
    if (!available) return;
    let mounted = true;
    setError('');
    preparePush().then(async (registration) => {
      const current = await registration.pushManager.getSubscription();
      if (!mounted) return;
      setWorker(registration);
      setEnabled(!!current && Notification.permission === 'granted' && localStorage.getItem('organizer-push') === 'true');
    }).catch((problem: Error) => {
      if (mounted) setError(problem.message);
    });
    return () => { mounted = false; };
  }, [available, setupAttempt]);

  async function toggle() {
    if (!worker) {
      setSetupAttempt((attempt) => attempt + 1);
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await setPush(!enabled, worker);
      setEnabled(!enabled);
      setMessage(enabled ? 'Notifications turned off.' : 'Notifications turned on.');
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  return <Dialog title="Notifications" close={close}>
    <div className="form">
      <p>Get reminders on this device even when the organizer is closed.</p>
      {needsInstallation && <p className="feedback">In Safari, add the organizer to your Home Screen, then open it from there to turn on notifications.</p>}
      {available && <button className="primary" disabled={busy || (!worker && !error)} onClick={toggle}>
        {busy ? 'Updating…' : !worker ? (error ? 'Retry setup' : 'Getting notifications ready…')
          : enabled ? 'Turn off notifications' : 'Turn on notifications'}
      </button>}
      {!available && !needsInstallation && <p className="feedback">Notifications are unavailable in this browser.</p>}
      {error && <p className="feedback error" role="alert">{error}</p>}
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
    <a className="secondary" href="#getting-started" onClick={close}>Getting started</a>
    <button className="secondary" type="button" disabled={busy} onClick={signOut}>
      <LogOut size={18} />{busy ? 'Signing out…' : 'Sign out'}
    </button>
    {error && <p className="feedback error" role="alert">{error}</p>}
  </Dialog>;
}

function EntryDetail({ entry, data, onEdit, onToggle, onFollowUp, onLogReason }: {
  entry: Entry | undefined; data: Snapshot; onEdit: () => void; onToggle: () => Promise<void>;
  onFollowUp: (relation: TaskRelation) => void; onLogReason: () => void;
}) {
  const domain = data.domains.find((candidate) => candidate.id === entry?.domain_id);
  const sport = entry ? sportOf(entry) : null;
  const back = entry?.kind === 'event' ? (sport ? calendarEventHref(entry) : '#calendar') : entry?.kind === 'watch' ? '#de-vazut' :
    entry?.kind === 'inbox' ? '#inbox' : entry?.kind === 'task' ? '#tasks'
      : entry?.kind === 'resolution' ? '#year' : domain ? `#domenii/${domain.id}` : '#azi';
  const from = entryReturn();
  return <>
    <a className="text-button back" href={from ?? back} onClick={(event) => {
      if (!from || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.back();
    }}><ChevronLeft size={17} /> Back</a>
    {entry ? <>
      <header className="view-heading detail-heading"><div><p className="date-line">{sport ? `Fun · ${sport === 'other' ? 'Sports' : sportLabels[sport]}` : kinds[entry.kind]}{domain ? ` · ${domainLabel(domain)}` : ''}</p>
        <h1>{entryTitle(entry)}</h1></div>
        <div className="task-actions">
          {(entry.kind === 'task' || entry.kind === 'watch' || entry.kind === 'resolution') &&
            <a className="secondary" href={`#focus/${today()}/${entry.id}`}>Plan activity</a>}
          {!(entry.kind === 'checkin' && entry.goal_key) && <button className="secondary" onClick={onEdit}>
            {entry.kind === 'inbox' ? 'Edit or move' : 'Edit'}
          </button>}
        </div>
      </header>
      <section className="panel detail-body">
        <dl>
          {entry.task_urgent && <div><dt>Priority</dt><dd><span className="urgent-badge">Urgent</span></dd></div>}
          {(entry.day || entry.kind === 'task') && <div><dt>{entry.kind === 'task' ? 'Due date' : 'Date'}</dt>
            <dd>{entry.day ? dateLabel(entry.day) : 'No deadline'}</dd></div>}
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
      {entry.kind === 'task' && <TaskDetails key={entry.id} task={entry} entries={data.entries} onToggle={onToggle} onFollowUp={onFollowUp} onLogReason={onLogReason} />}
    </> : <h1>Entry not found</h1>}
  </>;
}

function SignInGate() {
  const [session, setSession] = useState<Session | null | undefined>(client ? undefined : null);
  const [error, setError] = useState(authError() ? 'Could not sign in with this Google account.' : '');
  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, current) => setSession(current)).data.subscription;
    return () => subscription?.unsubscribe();
  }, []);

  if (session) return <App key={session.user.id} />;
  return <div className="login">
    <main className="login-card">
      <p className="brand-mark">2027<span aria-hidden="true">.</span></p>
      <div className="login-content">
        <h1>Personal organizer</h1>
        {session === undefined ? <p role="status">Checking your session…</p> : <button className="primary" disabled={!client}
          onClick={() => login().catch((problem: Error) => setError(problem.message))}>Continue with Google</button>}
        {!client && <p className="feedback">Supabase connection is not configured.</p>}
        {error && <p className="feedback error" role="alert">{error}</p>}
      </div>
    </main>
  </div>;
}

function GettingStarted() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function finish() {
    setBusy(true);
    setError('');
    try {
      await organizerOnboarding(true);
      location.hash = 'azi';
    } catch (problem) {
      setError((problem as Error).message);
    } finally { setBusy(false); }
  }
  return <>
    <header className="view-heading"><h1>Getting started</h1></header>
    <div className="getting-started">
      <section className="panel" aria-labelledby="setup-health">
        <h2 id="setup-health">Connect Google Health</h2>
        <p>Use the Google account linked to Fitbit to see your sleep, steps and resting heart rate. The organizer requests read-only access.</p>
        <a className="secondary" href="#domenii/health">Open Health settings</a>
      </section>
      <section className="panel" aria-labelledby="setup-chatgpt">
        <h2 id="setup-chatgpt">ChatGPT</h2>
        <p>Availability depends on your ChatGPT account. Connecting ChatGPT to invited accounts is planned separately.</p>
      </section>
    </div>
    <button className="primary" type="button" disabled={busy} onClick={() => void finish()}>
      {busy ? 'Saving…' : 'Go to Today'}
    </button>
    {error && <p className="feedback error" role="alert">{error}</p>}
  </>;
}

function App() {
  const [route, setRoute] = useState(readRoute);
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [finishedTask, setFinishedTask] = useState<Entry>();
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
    return () => {
      window.removeEventListener('hashchange', listener);
      window.clearInterval(tick);
    };
  }, []);

  useEffect(() => {
    const back = sessionStorage.getItem('organizer-return');
    if (back) {
      sessionStorage.removeItem('organizer-return');
      location.hash = back;
    }
  }, []);

  useEffect(() => {
    let active = true;
    organizerOnboarding().then((show) => {
      if (active && show && !location.hash) location.replace('#getting-started');
    }).catch(() => {
      // The guide is also available from Account.
    });
    return () => { active = false; };
  }, []);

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
    void refresh();
    const visible = () => {
      if (document.visibilityState === 'visible') { setDate(today()); void refresh(); }
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      fetchId.current++;
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);

  const attempt = async (action: () => Promise<unknown>) => {
    try { await action(); await refresh(); }
    catch (problem) { setError((problem as Error).message); }
  };

  const page = navigation.some(({ path }) => path === route[0]) ||
    ['cauta', 'intrare', 'tasks', 'review', 'year', 'focus', 'getting-started'].includes(route[0])
    ? route[0] : 'azi';
  const selected = route[1] || '';
  const reviewWeek = page === 'review' ? weekOf(calendarDate(selected, date))[0] : undefined;
  const onAdd = (options?: FormOptions) => setModal(options ?? {});
  const areaSection = areaSections.find(({ path }) => path === selected);
  const recoveryArea = page === 'domenii' && areaSection?.path === 'recovery';
  const journalArea = page === 'domenii' && areaSection?.path === 'journal';
  const roomsArea = page === 'domenii' && areaSection?.path === 'rooms';
  const placeholderArea = areaSection && (areaSection.path === 'work' || areaSection.path === 'education') ? areaSection : undefined;
  const domain = data?.domains.find(({ id }) => id === selected)
    ?? data?.domains.find(({ key }) => key === 'sport') ?? data?.domains[0];
  const healthArea = page === 'domenii' && !placeholderArea && !recoveryArea && !journalArea && !roomsArea && (domain?.key === 'sport' || !domain);
  const addOptions: FormOptions = page === 'azi' ? { kind: 'task', day: date.toString() }
    : page === 'calendar' ? { kind: 'event', day: calendarDate(selected, date).toString() }
    : page === 'tasks' || page === 'review' ? { kind: 'task' }
    : page === 'inbox' ? { kind: 'inbox' }
    : page === 'de-vazut' ? { kind: 'watch' }
    : page === 'domenii' && !placeholderArea ? { domain: domain?.id }
    : {};
  const onToggle = (entry: Entry) => attempt(async () => {
    const saved = await save({ request_id: crypto.randomUUID(), id: entry.id, done: !entry.done });
    setFinishedTask(saved.done ? saved : undefined);
  });
  const onGoal = (goal: Goal, updated: number) => attempt(() => markGoal(goal, updated));
  const props = data && { data, date, onAdd, onToggle, onGoal };
  const entry = data?.entries.find((item) => item.id === selected);
  const close = () => setModal(null);
  return <div className="shell">
    <header className="topbar">
      <div className="topbar-inner">
        <a className="brand-mark home-link" href="#azi" aria-label="2027 home">2027<span aria-hidden="true">.</span></a>
        <nav className="nav" aria-label="Main navigation">
          {navigation.map(({ path, name, icon: Icon, ...item }) => path === 'domenii'
            ? <AreasMenu key={path} current={page === path}
              selected={page === path ? (areaSection?.path ?? (healthArea ? 'health' : '')) : ''} />
            : <a className="nav-control" key={path} href={`#${path}`} aria-label={name}
              aria-current={page === path ? 'page' : undefined}>
              <Icon className="nav-icon" size={20} aria-hidden="true" />
              <span>{'shortName' in item ? <><span className="nav-full">{name}</span><span className="nav-short" aria-hidden="true">{item.shortName}</span></> : name}</span>
            </a>)}
        </nav>
        <div className="topbar-actions">
          <a className="search-link icon-btn" href="#cauta" aria-label="Search"><Search size={19} /></a>
          <button className="icon-btn" onClick={() => setModal('push')} aria-label="Notifications"><Bell size={20} /></button>
          <button className="icon-btn" type="button" onClick={() => setModal('account')} aria-label="Account"><CircleUserRound size={20} /></button>
          {!recoveryArea && !journalArea && !roomsArea && page !== 'year' && page !== 'focus' &&
            <button className="primary add" disabled={!data} onClick={() => onAdd(addOptions)}><Plus size={19} /> Add</button>}
        </div>
      </div>
    </header>
    <div className="workspace">
      <main className="main" ref={mainRef} tabIndex={-1}>
        {error && <div className="feedback error page-error" role="alert"><CircleAlert size={18} aria-hidden="true" /><span>{error}</span><button className="secondary" onClick={refresh}>Retry</button></div>}
        <p className="sr-only" role="status">{notice}</p>
        {finishedTask && page !== 'intrare' && page !== 'domenii' && <div className="feedback task-completed">
          <span role="status"><strong>Completed</strong> · {finishedTask.title}</span>
          <button type="button" className="secondary" onClick={() => {
            onAdd({ kind: 'task', domain: finishedTask.domain_id ?? undefined,
              followUp: { parent: finishedTask, relation: 'next', complete: false } });
            setFinishedTask(undefined);
          }}>Add next step</button>
          <button type="button" className="icon-btn" aria-label="Dismiss task confirmation" onClick={() => setFinishedTask(undefined)}><X size={18} /></button>
        </div>}
        {!data && !error && page !== 'startups' && <div className="loading-view" role="status">
          <span className="sr-only">Loading your organizer…</span>
          <div className="loading-heading" aria-hidden="true" />
          <div className="loading-body" aria-hidden="true"><i /><i /><i /></div>
        </div>}
        {page === 'startups' && <Suspense fallback={<p className="empty" role="status">Loading startup ideas…</p>}>
          <StartupIdeas key={selected} id={selected} documentIndex={route[2]} />
        </Suspense>}
        {props && page !== 'startups' && <>
          {page === 'getting-started' ? <GettingStarted />
            : page === 'domenii' ? roomsArea ? <SharedRooms key={route[2] ?? 'rooms'} id={route[2]} />
            : journalArea ? <Journal today={date.toString()} privateJournal={route[2] === 'private'} />
            : recoveryArea ? <Recovery today={date} /> : placeholderArea ? <>
            <header className="view-heading"><h1>{placeholderArea.label}</h1></header>
            <section className="panel"><p className="empty">This area is empty for now.</p></section>
          </> : <Domains {...props} selected={selected} newDomain={() => setModal('domain')}
            summary={healthArea ? <HealthDashboard /> : undefined} />
            : page === 'calendar' ? <Calendar {...props} selected={selected} />
            : page === 'focus' ? <FocusPage key={route.join('/')} active={calendarDate(selected, date)} today={date}
              suggested={data.entries.find((item) => item.id === route[2])} />
            : page === 'year' ? <YearOverview data={data} today={date} onAdd={() => onAdd({ kind: 'resolution' })} />
            : page === 'inbox' ? <Collection title="Inbox" entries={data.entries.filter((item) => item.kind === 'inbox')} onToggle={onToggle} />
            : page === 'de-vazut' ? <Watchlist entries={data.entries} onToggle={onToggle} />
            : reviewWeek ? <WeeklyReview key={reviewWeek.toString()} entries={data.entries} week={reviewWeek} today={date} />
            : page === 'tasks' ? <Tasks entries={data.entries} />
            : page === 'cauta' ? <Collection title="Search" entries={data.entries} onToggle={onToggle} query={query} onQuery={setQuery} />
            : page === 'intrare' ? <EntryDetail entry={entry} data={data} onEdit={() => entry && onAdd({ entry })}
              onToggle={async () => { if (entry && location.hash === entryHref(entry.id)) await onToggle(entry); }}
              onLogReason={() => entry && onAdd({ entry, focusReason: true })}
              onFollowUp={(relation) => entry && onAdd({
                kind: 'task', domain: entry.domain_id ?? undefined,
                followUp: { parent: entry, relation, complete: relation === 'next' && !entry.done },
              })} />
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
    {modal && typeof modal === 'object' && data && <Dialog title={modal.followUp ? (modal.followUp.relation === 'next' ? 'Add next step' : 'Add subtask') : modal.entry ? 'Edit entry' : 'Add entry'} close={close}>
      <EntryForm options={modal} domains={data.domains} entries={data.entries} onSave={async (draft) => {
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

createRoot(document.getElementById('root')!).render(<SignInGate />);
