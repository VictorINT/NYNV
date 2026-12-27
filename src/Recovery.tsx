import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import { Check, Circle, LockKeyhole, Minus, Plus } from 'lucide-react';
import {
  addRecoveryHabit, lockRecovery, recoveryHabits, RecoveryLocked, recoveryStatus, saveRecoveryCheckIn,
  unlockRecovery, type RecoveryHabit,
} from './api';
import { dateLabel } from './model';

const no = 'Didn’t give in';
const yes = 'Gave in';
const outcome = (value: boolean | undefined) => value === undefined ? 'No check-in' : value ? yes : no;

export function Recovery({ today }: { today: Temporal.PlainDate }) {
  const [configured, setConfigured] = useState<boolean>();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState(0);
  const activeToken = useRef('');
  const attempt = useRef(0);

  const revoke = useCallback(() => {
    attempt.current++;
    const previous = activeToken.current;
    activeToken.current = '';
    if (previous) void lockRecovery(previous).catch(() => {});
  }, []);

  const lock = useCallback(() => {
    revoke();
    setToken('');
    setBusy(false);
  }, [revoke]);

  useEffect(() => {
    let mounted = true;
    setError('');
    recoveryStatus().then((result) => {
      if (mounted) setConfigured(result.configured);
    }).catch(() => { if (mounted) setError('Could not check the lock. Try again.'); });
    return () => { mounted = false; };
  }, [request]);

  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') lock(); };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('blur', lock);
    window.addEventListener('pagehide', lock);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('blur', lock);
      window.removeEventListener('pagehide', lock);
      revoke();
    };
  }, [lock, revoke]);

  useEffect(() => {
    if (!token) return;
    const idleLimit = 60_000;
    let lastActivity = Date.now();
    let idle = setTimeout(lock, idleLimit);
    const activity = () => {
      const now = Date.now();
      if (now - lastActivity >= idleLimit) { lock(); return; }
      lastActivity = now;
      clearTimeout(idle);
      idle = setTimeout(lock, idleLimit);
    };
    const expiry = setTimeout(lock, 15 * 60_000);
    window.addEventListener('pointerdown', activity);
    window.addEventListener('keydown', activity);
    window.addEventListener('scroll', activity, { passive: true });
    return () => {
      clearTimeout(idle);
      clearTimeout(expiry);
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('keydown', activity);
      window.removeEventListener('scroll', activity);
    };
  }, [token, lock]);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = String(values.get('password') ?? '');
    const settingUp = configured === false;
    if (settingUp && password !== values.get('confirm')) { setError('The passwords do not match.'); return; }
    if (settingUp && (password.length < 10 || new TextEncoder().encode(password).length > 72)) {
      setError('Use at least 10 characters and an encoded length of at most 72 bytes.');
      return;
    }
    const version = ++attempt.current;
    setError('');
    setBusy(true);
    form.reset();
    try {
      const result = await unlockRecovery(password, settingUp);
      if (result.status === 'unlocked') {
        if (version !== attempt.current || document.visibilityState === 'hidden') {
          void lockRecovery(result.token).catch(() => {});
          return;
        }
        activeToken.current = result.token;
        setConfigured(true);
        setToken(result.token);
      } else if (version === attempt.current) {
        if (result.status === 'configured' || result.status === 'setup') setConfigured(result.status === 'configured');
        else setError(result.status === 'rate_limited' ? 'Too many attempts. Try again in a minute.' :
          result.status === 'weak' ? 'Choose a password with at least 10 characters.' : 'The password is incorrect.');
      }
    } catch { if (version === attempt.current) setError('Could not unlock Recovery. Try again.'); }
    finally { if (version === attempt.current) setBusy(false); }
  }

  if (token) return <RecoveryCheckIns today={today} token={token} onLock={lock} />;
  return <>
    <header className="view-heading"><h1>Recovery</h1></header>
    <section className="panel recovery-lock" aria-labelledby="recovery-lock-title">
      <div className="section-head"><h2 id="recovery-lock-title">{configured === false ? 'Set a password' : 'Recovery is locked'}</h2><LockKeyhole size={21} aria-hidden="true" /></div>
      {configured === undefined ? error
        ? <button className="secondary" onClick={() => setRequest((value) => value + 1)}>Retry</button>
        : <p className="empty" role="status">Checking lock…</p>
        : <form className="form" onSubmit={(event) => void unlock(event)}>
          {configured === false && <p className="date-line">Use a separate password with at least 10 characters.</p>}
          <label>Password<input type="password" name="password" required minLength={configured ? undefined : 10}
            autoComplete={configured ? 'current-password' : 'new-password'} disabled={busy} /></label>
          {!configured && <label>Confirm password<input type="password" name="confirm" required
            autoComplete="new-password" disabled={busy} /></label>}
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Checking…' : configured ? 'Unlock' : 'Set password'}
          </button>
        </form>}
      {error && <p className="feedback error" role="alert">{error}</p>}
    </section>
  </>;
}

function RecoveryCheckIns({ today, token, onLock }: { today: Temporal.PlainDate; token: string; onLock: () => void }) {
  const todayKey = today.toString();
  const [picked, setPicked] = useState('');
  const day = picked || todayKey;
  const [report, setReport] = useState<{ day: string; habits: RecoveryHabit[] }>();
  const habits = report?.day === day ? report.habits : undefined;
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const pendingHabit = useRef<{ id: string; name: string }>();
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    setError('');
    setNotice('');
    recoveryHabits(token, day).then((habits) => {
      if (active) setReport({ day, habits });
    }).catch((problem: Error) => {
      if (!active) return;
      if (problem instanceof RecoveryLocked) onLock();
      else setError(problem.message);
    });
    return () => { active = false; };
  }, [day, attempt, token, onLock]);

  async function write(save: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await save(); }
    catch (problem) {
      if (problem instanceof RecoveryLocked) onLock();
      else setError((problem as Error).message);
    }
    finally { setBusy(false); }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    if (!name) { setError('Enter a habit name.'); return; }
    if (pendingHabit.current?.name !== name) pendingHabit.current = { id: crypto.randomUUID(), name };
    const { id } = pendingHabit.current;
    void write(async () => {
      const habit = await addRecoveryHabit(token, id, name);
      setReport((current) => current && current.day === day ? {
        ...current, habits: [...current.habits.filter((item) => item.id !== habit.id), habit],
      } : current);
      setAdding(false);
      pendingHabit.current = undefined;
      setNotice('Habit added.');
    });
  }

  function checkIn(habit: RecoveryHabit, value: boolean | null) {
    void write(async () => {
      await saveRecoveryCheckIn(token, habit.id, day, value);
      setReport((current) => current && current.day === day ? {
        ...current, habits: current.habits.map((item) => {
          if (item.id !== habit.id) return item;
          const days = { ...item.days };
          if (value === null) delete days[day];
          else days[day] = value;
          return { ...item, days };
        }),
      } : current);
      setNotice(value === null ? 'Check-in cleared.' : 'Check-in saved.');
    });
  }

  const end = Temporal.PlainDate.from(day);
  const dates = Array.from({ length: 7 }, (_, index) => end.subtract({ days: 6 - index }).toString());
  return <>
    <header className="view-heading">
      <div><h1>Recovery</h1><p className="date-line">Private daily check-ins</p></div>
      <div className="recovery-actions">
        <button className="secondary" type="button" onClick={onLock}><LockKeyhole size={17} aria-hidden="true" /> Lock</button>
        <button className="primary" type="button" ref={addButton} onClick={() => setAdding((value) => !value)}
          aria-expanded={adding} aria-controls="recovery-add" disabled={!habits || busy}><Plus size={18} aria-hidden="true" /> Add habit</button>
      </div>
    </header>
    <div className="recovery-content">
      <div id="recovery-add" hidden={!adding}>
        {adding && <form className="panel form recovery-add" onSubmit={add}>
          <label>Habit name<input name="name" maxLength={100} required autoFocus disabled={busy} /></label>
          <div className="recovery-actions">
            <button className="primary" disabled={busy}>Save habit</button>
            <button className="secondary" type="button" disabled={busy} onClick={() => {
              setAdding(false); setError(''); addButton.current?.focus();
            }}>Cancel</button>
          </div>
        </form>}
      </div>
      <div className="recovery-day">
        <label>Check-in date<input type="date" min="1900-01-01" max={todayKey} value={day} disabled={busy}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (value >= '1900-01-01' && value <= todayKey) setPicked(value === todayKey ? '' : value);
          }} /></label>
        {picked && <button className="text-button" type="button" disabled={busy} onClick={() => setPicked('')}>Today</button>}
      </div>
      <p className="sr-only" role="status">{notice}</p>
      {error && <div className="feedback error page-error" role="alert">
        <span>{error}</span>{!habits && <button className="secondary" onClick={() => setAttempt((value) => value + 1)}>Retry</button>}
      </div>}
      {!habits && !error && <p className="empty" role="status">Loading check-ins…</p>}
      {habits?.length === 0 && <p className="panel empty">Add a habit to start checking in.</p>}
      {habits?.map((habit) => {
        const value = habit.days[day];
        const without = dates.filter((date) => habit.days[date] === false).length;
        const withLapse = dates.filter((date) => habit.days[date] === true).length;
        const id = `recovery-${habit.id}`;
        return <section className="panel recovery-card" key={habit.id} aria-labelledby={id}>
          <h2 id={id}>{habit.name}</h2>
          <div className="recovery-actions" role="group" aria-label="Daily check-in">
            <button className="secondary recovery-no" type="button" aria-pressed={value === false}
              disabled={busy} onClick={() => checkIn(habit, false)}>{no}</button>
            <button className="secondary recovery-yes" type="button" aria-pressed={value === true}
              disabled={busy} onClick={() => checkIn(habit, true)}>{yes}</button>
            {value !== undefined && <button className="text-button" type="button" disabled={busy}
              onClick={() => checkIn(habit, null)}>Clear check-in</button>}
          </div>
          <p className="date-line recovery-totals">Last 7 days · {without} without · {withLapse} gave in · {7 - without - withLapse} unlogged</p>
          <ol className="recovery-history" aria-label="Last seven days">
            {dates.map((date) => {
              const result = habit.days[date];
              const Icon = result === false ? Check : result === true ? Circle : Minus;
              return <li key={date} data-result={result === undefined ? 'unset' : result ? 'yes' : 'no'}
                title={`${dateLabel(date)} · ${outcome(result)}`}>
                <span aria-hidden="true">{dateLabel(date, { weekday: 'short' })}</span>
                <Icon size={16} aria-hidden="true" />
                <span className="sr-only">{dateLabel(date)} · {outcome(result)}</span>
              </li>;
            })}
          </ol>
        </section>;
      })}
    </div>
  </>;
}
