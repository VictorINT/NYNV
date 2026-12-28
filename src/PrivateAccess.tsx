import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { LockKeyhole } from 'lucide-react';
import { lockRecovery, recoveryStatus, unlockRecovery } from './api';

export function PrivateAccess({ title, showHeading = true, children }: {
  title: string; showHeading?: boolean; children: (token: string, lock: () => void) => ReactNode;
}) {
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
    } catch { if (version === attempt.current) setError('Could not unlock this section. Try again.'); }
    finally { if (version === attempt.current) setBusy(false); }
  }

  if (token) return <>{children(token, lock)}</>;
  return <>
    {showHeading && <header className="view-heading"><h1>{title}</h1></header>}
    <section className="panel recovery-lock" aria-labelledby="recovery-lock-title">
      <div className="section-head"><h2 id="recovery-lock-title">{configured === false ? 'Set a password' : `${title} is locked`}</h2><LockKeyhole size={21} aria-hidden="true" /></div>
      {configured === undefined ? error
        ? <button className="secondary" onClick={() => setRequest((value) => value + 1)}>Retry</button>
        : <p className="empty" role="status">Checking lock…</p>
        : <form className="form" onSubmit={(event) => void unlock(event)}>
          {configured === false && <p className="date-line">This password protects Recovery and your private journal. Use at least 10 characters.</p>}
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
