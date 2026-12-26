import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { Bell, ChevronLeft, CircleUserRound, LogOut, Plus, Search, X } from 'lucide-react';
import { addDomain, client, login, markGoal, pushSupported, save, setPush, snapshot, vapidKey } from './api';
import { EntryForm, type FormOptions } from './EntryForm';
import { Calendar, Collection, Domains, Today, calendarDate, navigation } from './views';
import { dateLabel, kinds, timeLabel, today, type Entry, type Goal, type Snapshot } from './model';
import { entryReturn, openEntry } from './navigation';
import './style.css';

const readRoute = () => window.location.hash.slice(1).split('/');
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
    <div className="dialog-head"><h2 id="dialog-title">{title}</h2><button className="icon-btn" type="button" aria-label="Închide" onClick={close}><X size={21} /></button></div>
    {children}
  </dialog>;
}

function DomainForm({ onSave }: { onSave: (name: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name')).trim();
    if (!name) return setError('Scrie numele domeniului.');
    setBusy(true);
    setError('');
    try { await onSave(name); }
    catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }
  return <form className="form" onSubmit={submit}>
    <label>Nume<input name="name" data-initial-focus maxLength={100} required disabled={busy} /></label>
    {error && <p className="feedback error" role="alert">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Se salvează…' : 'Adaugă domeniul'}</button>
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
  return <Dialog title="Notificări" close={close}>
    <div className="form">
      <p>Primești remindere pe acest dispozitiv chiar și când organizatorul este închis.</p>
      <p>Pe iPhone, deschide site-ul în Safari, adaugă-l pe ecranul principal și activează notificările din aplicația instalată.</p>
      {available ? <button className="primary" disabled={busy} onClick={async () => {
        setBusy(true); setMessage('');
        try {
          await setPush(!enabled);
          setEnabled(!enabled);
          setMessage(enabled ? 'Notificări oprite.' : 'Notificări activate.');
        } catch (problem) { setMessage((problem as Error).message); }
        finally { setBusy(false); }
      }}>{busy ? 'Se actualizează…' : enabled ? 'Oprește notificările' : 'Activează notificările'}</button>
        : <p className="feedback">Notificările nu sunt disponibile pe acest dispozitiv.</p>}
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
      if (error) throw new Error('Deconectarea nu a reușit.');
      close();
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <Dialog title="Cont" close={close}>
    <button className="secondary" type="button" disabled={busy} onClick={signOut}>
      <LogOut size={18} />{busy ? 'Se deconectează…' : 'Deconectare'}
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
    }}><ChevronLeft size={17} /> Înapoi</a>
    {entry ? <>
      <header className="view-heading detail-heading"><div><p className="date-line">{kinds[entry.kind]}{domain ? ` · ${domain.name}` : ''}</p>
        <h1>{entry.title}</h1></div>
        {!(entry.kind === 'checkin' && entry.goal_key) && <button className="secondary" onClick={onEdit}>
          {entry.kind === 'inbox' ? 'Corectează sau mută' : 'Editează'}
        </button>}
      </header>
      <section className="panel detail-body">
        <dl>
          {entry.day && <div><dt>{entry.kind === 'task' ? 'Termen' : 'Data'}</dt><dd>{dateLabel(entry.day)}</dd></div>}
          {entry.starts_at && <div><dt>Ora de start</dt><dd>{dateTime(entry.starts_at)} · București</dd></div>}
          {entry.kind === 'event' &&
            <div><dt>Reminder</dt><dd>{entry.reminder_at ? dateTime(entry.reminder_at) + ` (${entry.reminder_minutes} min înainte)` : 'Oprit'}</dd></div>}
          {entry.kind === 'task' && <div><dt>Stare</dt><dd>{entry.done ? 'Finalizat' : 'De făcut'}</dd></div>}
          {entry.value !== null && <div><dt>Valoare</dt><dd>{entry.value.toLocaleString('ro-RO')}</dd></div>}
          {entry.source_url && <div><dt>Sursă</dt><dd><a href={entry.source_url} target="_blank" rel="noreferrer">Deschide sursa</a></dd></div>}
          {entry.notes && <div><dt>Notițe</dt><dd>{entry.notes}</dd></div>}
          {entry.original_text && <div><dt>Text original</dt><dd>{entry.original_text}</dd></div>}
        </dl>
        {!entry.day && !entry.starts_at && entry.kind !== 'task' && entry.value === null &&
          !entry.source_url && !entry.notes && !entry.original_text && <p className="empty">Niciun detaliu adăugat.</p>}
      </section>
    </> : <h1>Intrarea nu a fost găsită</h1>}
  </>;
}

function App() {
  const [session, setSession] = useState<Session | null | undefined>(client ? undefined : null);
  const [route, setRoute] = useState(readRoute);
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState(authError() ? 'Conectarea cu acest cont Google nu a reușit.' : '');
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
      <div className="brand login-brand" aria-hidden="true"><span>20<span>27</span></span></div>
      <h1>Organizator personal</h1>
      {session === undefined ? <p role="status">Se verifică sesiunea…</p> : <button className="primary" disabled={!client}
        onClick={() => login().catch((problem: Error) => setError(problem.message))}>Continuă cu Google</button>}
      {!client && <p className="feedback">Conexiunea cu Supabase trebuie configurată.</p>}
      {error && <p className="feedback error" role="alert">{error}</p>}
    </main>
  </div>;

  const page = navigation.some(({ path }) => path === route[0]) || route[0] === 'cauta' || route[0] === 'intrare'
    ? route[0] : 'azi';
  const selected = route[1] || '';
  const onAdd = (options?: FormOptions) => setModal(options ?? {});
  const domain = data?.domains.find(({ id }) => id === selected) ?? data?.domains[0];
  const addOptions: FormOptions = page === 'azi' ? { kind: 'task', day: date.toString() }
    : page === 'calendar' ? { kind: 'event', day: calendarDate(selected, date).toString() }
    : page === 'inbox' ? { kind: 'inbox' }
    : page === 'de-vazut' ? { kind: 'watch' }
    : page === 'domenii' ? { domain: domain?.id }
    : {};
  const onToggle = (entry: Entry) => attempt(() => save({ request_id: crypto.randomUUID(), id: entry.id, done: !entry.done }));
  const onGoal = (goal: Goal, updated: number) => attempt(() => markGoal(goal, updated));
  const props = data && { data, date, onAdd, onToggle, onGoal };
  const entry = data?.entries.find((item) => item.id === selected);
  const close = () => setModal(null);
  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><span>20<span>27</span></span><small>Organizator<br />personal</small></div>
      <nav className="nav" aria-label="Navigare principală">
        {navigation.map(({ path, name, icon: Icon }) => <a key={path} href={`#${path}`} aria-current={page === path ? 'page' : undefined}><Icon size={20} /><span>{name}</span></a>)}
      </nav>
      <div className="side-footer">
        <button type="button" onClick={() => setModal('account')}><CircleUserRound size={18} /><span>Cont</span></button>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="mobile-identity">
          <span className="mobile-brand">20<span>27</span></span>
          <button className="icon-btn" type="button" onClick={() => setModal('account')} aria-label="Cont"><CircleUserRound size={20} /></button>
        </div>
        <div className="topbar-actions">
          <a className="icon-btn" href="#cauta" aria-label="Caută"><Search size={20} /></a>
          <button className="icon-btn" onClick={() => setModal('push')} aria-label="Notificări"><Bell size={20} /></button>
          <button className="primary add" disabled={!data} onClick={() => onAdd(addOptions)}><Plus size={19} /> Adaugă</button>
        </div>
      </header>
      <main className="main" ref={mainRef} tabIndex={-1}>
        {error && <div className="feedback error" role="alert">{error} <button className="text-button" onClick={refresh}>Reîncearcă</button></div>}
        <p className="sr-only" role="status">{notice}</p>
        {!data && !error && <p role="status">Se încarcă organizatorul…</p>}
        {props && <>
          {page === 'domenii' ? <Domains {...props} selected={selected} newDomain={() => setModal('domain')} />
            : page === 'calendar' ? <Calendar {...props} selected={selected} />
            : page === 'inbox' ? <Collection title="Inbox" entries={data.entries.filter((item) => item.kind === 'inbox')} onToggle={onToggle} />
            : page === 'de-vazut' ? <Collection title="De văzut" entries={data.entries.filter((item) => item.kind === 'watch')} onToggle={onToggle} />
            : page === 'cauta' ? <Collection title="Caută" entries={data.entries} onToggle={onToggle} query={query} onQuery={setQuery} />
            : page === 'intrare' ? <EntryDetail entry={entry} data={data} onEdit={() => entry && onAdd({ entry })} />
            : <Today {...props} />}
        </>}
      </main>
    </div>
    {modal === 'push' && <PushPanel close={close} />}
    {modal === 'account' && <AccountPanel close={close} />}
    {modal === 'domain' && <Dialog title="Domeniu nou" close={close}>
      <DomainForm onSave={async (name) => {
        const created = await addDomain(name);
        setNotice(`Domeniu adăugat: ${name}`);
        close(); location.hash = `domenii/${created.id}`; await refresh();
      }} />
    </Dialog>}
    {modal && typeof modal === 'object' && data && <Dialog title={modal.entry ? 'Editează intrarea' : 'Adaugă o intrare'} close={close}>
      <EntryForm options={modal} domains={data.domains} onSave={async (draft) => {
        const saved = await save(draft);
        setData((current) => current && {
          ...current,
          entries: current.entries.some((item) => item.id === saved.id)
            ? current.entries.map((item) => item.id === saved.id ? saved : item)
            : [saved, ...current.entries],
        });
        setNotice(`Salvat: ${saved.title}`);
        close();
        openEntry(saved.id);
        await refresh();
      }} />
    </Dialog>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
