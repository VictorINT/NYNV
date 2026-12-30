import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, X } from 'lucide-react';
import { client, healthReport, snapshot } from './api';
import { dateLabel, entryTitle, type Entry, type HealthReport } from './model';

type Point = { x: number; y: number };
type Member = { id: string; name: string; is_you: boolean; is_owner: boolean };
type Player = Member & { x: number | null; y: number | null };
type DailyHealth = NonNullable<Extract<HealthReport, { status: 'connected' }>['today']>;
type Corner = { resolutions: { title: string; notes: string | null }[]; health: DailyHealth | null };
type ShareSettings = { resolution_ids: string[]; health_shared_today: boolean };

const movement = { w: 'up', arrowup: 'up', s: 'down', arrowdown: 'down', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right' } as const;
type Direction = typeof movement[keyof typeof movement];
const controls = [{ direction: 'up', Icon: ArrowUp }, { direction: 'left', Icon: ArrowLeft },
  { direction: 'down', Icon: ArrowDown }, { direction: 'right', Icon: ArrowRight }] as const;
const metrics = [
  { key: 'steps', title: 'Steps', field: 'steps', format: (n: number) => n.toLocaleString('en-GB') },
  { key: 'lastNightSleepMinutes', title: 'Last night’s sleep', field: 'sleep', format: (n: number) => `${Math.floor(n / 60)}h ${n % 60}m` },
  { key: 'restingBpm', title: 'Resting heart rate', field: 'resting_hr', format: (n: number) => `${n} bpm` },
] as const;
type Metric = typeof metrics[number]['key'];

async function game<T>(room: string, action: string, payload: object = {}): Promise<T> {
  const { data, error } = await client!.rpc('organizer_room_game', { action, payload: { room_id: room, ...payload } });
  if (error?.code === 'P0001') throw new Error(error.message);
  if (error) throw new Error('Could not access the room. Try again.');
  return data as T;
}

function anchors(members: Member[]) {
  const sorted = [...members].sort((a, b) => Number(b.is_owner) - Number(a.is_owner) || a.id.localeCompare(b.id));
  const across = Math.max(2, Math.ceil(sorted.length / 2));
  return sorted.map((member, index) => ({
    ...member, index, x: 19 + (index % across) * 62 / (across - 1), y: index < across ? 25 : 74,
  }));
}

function mapPosition(x: number, y: number, index = 0): CSSProperties {
  return { left: `${x}%`, top: `${y}%`, '--player-color': ['#9999ff', '#d66853', '#82caba', '#d7b978'][index % 4] } as CSSProperties;
}

function RoomDialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    ref.current?.showModal();
    return () => { if (opener instanceof HTMLElement) opener.focus({ preventScroll: true }); };
  }, []);
  return <dialog className="room-corner-dialog" ref={ref} aria-labelledby="room-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="dialog-head"><h2 id="room-dialog-title">{title}</h2><button className="icon-btn" type="button" aria-label="Close corner" onClick={close}><X size={20} /></button></div>
    {children}
  </dialog>;
}

function FriendCorner({ room, partner }: { room: string; partner: Member }) {
  const [corner, setCorner] = useState<Corner>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const result = await game<Corner>(room, 'corner', { partner_id: partner.id });
        if (active) { setCorner(result); setError(''); }
      } catch (problem) {
        if (active) { setCorner(undefined); setError((problem as Error).message); }
      }
      if (active) timer = setTimeout(read, 5000);
    }
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, [room, partner.id]);
  if (error) return <p className="feedback error" role="alert">{error}</p>;
  if (!corner) return <p className="empty" role="status">Opening corner…</p>;
  return <div className="corner-content">
    <section>
      <h3>Resolutions</h3>
      {corner.resolutions.length ? <ul className="entries corner-resolutions">
        {corner.resolutions.map((entry, index) => <li key={index}><strong>{entry.title}</strong>{entry.notes && <p>{entry.notes}</p>}</li>)}
      </ul> : <p className="empty">No resolutions shared with you.</p>}
    </section>
    <section>
      <h3>Today’s health</h3>
      {corner.health ? <>
        <p className="date-line">{dateLabel(corner.health.date)} · Bucharest</p>
        <dl className="corner-metrics">{metrics.map(({ key, title, format }) => {
          const value = corner.health?.[key];
          return value == null ? null : <div key={key}><dt>{title}</dt><dd>{format(value)}</dd></div>;
        })}</dl>
      </> : <p className="empty">No health data shared with you today.</p>}
    </section>
  </div>;
}

function ShareWith({ room, partner, resolutions }: { room: string; partner: Member; resolutions: Entry[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [healthShared, setHealthShared] = useState(false);
  const [health, setHealth] = useState<DailyHealth>();
  const [selectedMetrics, setSelectedMetrics] = useState<Metric[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    game<ShareSettings>(room, 'sharing', { partner_id: partner.id }).then((result) => {
      if (!active) return;
      setSelected(result.resolution_ids.filter((id) => resolutions.some((entry) => entry.id === id)));
      setHealthShared(result.health_shared_today);
      setLoading(false);
    }).catch((problem: Error) => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [room, partner.id, resolutions]);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try { await work(); } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  return <div className="corner-content">
    {error && <p className="feedback error" role="alert">{error}</p>}
    {notice && <p className="feedback" role="status">{notice}</p>}
    <fieldset className="corner-fields" disabled={loading || busy}>
      <legend>Resolutions for {partner.name}</legend>
      <div className="corner-options">
        {resolutions.length ? resolutions.map((entry) => <label key={entry.id}>
          <input type="checkbox" checked={selected.includes(entry.id)} onChange={(event) => {
            const checked = event.currentTarget.checked;
            setSelected((current) => checked ? [...current, entry.id] : current.filter((id) => id !== entry.id));
          }} />{entryTitle(entry)}
        </label>) : <p className="empty">Add a resolution in 2027 Overview first.</p>}
      </div>
      {(resolutions.length > 0 || selected.length > 0) && <button className="secondary" type="button" onClick={() => void act(async () => {
        await game(room, 'save_resolutions', { partner_id: partner.id, resolution_ids: selected });
        setNotice('Resolution sharing updated.');
      })}>Save resolution sharing</button>}
    </fieldset>
    <fieldset className="corner-fields" disabled={loading || busy}>
      <legend>Today’s Google Health</legend>
      <p className="date-line">Choose exactly what {partner.name} can see in this room until midnight in Bucharest. You can stop sharing at any time.</p>
      <div className="task-actions">
        <button className="secondary" type="button" onClick={() => void act(async () => {
          const report = await healthReport();
          if (report.status !== 'connected' || !report.today) throw new Error('Connect Google Health from Areas → Health to preview today’s data.');
          setHealth(report.today);
          setSelectedMetrics([]);
        })}>{health ? 'Reload health preview' : 'Preview my health data'}</button>
        {healthShared && <button className="text-button" type="button" onClick={() => void act(async () => {
          await game(room, 'revoke_health', { partner_id: partner.id });
          setHealthShared(false);
          setNotice('Health sharing stopped.');
        })}>Stop sharing health</button>}
      </div>
      {health && <>
        <div className="corner-options">{metrics.map(({ key, title, format }) => {
          const value = health[key];
          return value == null ? null : <label key={key}>
            <input type="checkbox" checked={selectedMetrics.includes(key)} onChange={(event) => {
              const checked = event.currentTarget.checked;
              setSelectedMetrics((current) => checked ? [...current, key] : current.filter((item) => item !== key));
            }} />{title} · {format(value)}
          </label>;
        })}</div>
        {metrics.every(({ key }) => health[key] === null) && <p className="empty">Google Health has no measurements for today.</p>}
        <button className="primary" type="button" disabled={!selectedMetrics.length} onClick={() => void act(async () => {
          await game(room, 'share_health', {
            partner_id: partner.id, date: health.date,
            ...Object.fromEntries(metrics.filter(({ key }) => selectedMetrics.includes(key)).map(({ key, field }) => [field, health[key]])),
          });
          setHealthShared(true);
          setNotice(`Today’s selected metrics shared with ${partner.name}.`);
        })}>Share selected metrics</button>
      </>}
      <p className="date-line">We use Google Health data under its <a href="https://developers.google.com/health/policies/health-api-developer-user-data-policy"
        target="_blank" rel="noreferrer">Developer and User Data Policy</a>, including Limited Use.</p>
    </fieldset>
  </div>;
}

function MyCorner({ room, members }: { room: string; members: Member[] }) {
  const [resolutions, setResolutions] = useState<Entry[]>();
  const [recipient, setRecipient] = useState(members[0]?.id ?? '');
  const [error, setError] = useState('');
  const partner = members.find((member) => member.id === recipient);
  useEffect(() => {
    let active = true;
    snapshot().then((data) => { if (active) setResolutions(data.entries.filter((entry) => entry.kind === 'resolution')); })
      .catch((problem: Error) => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, []);

  if (!members.length) return <p className="empty">Invite a friend and wait for them to join before sharing.</p>;
  return <div className="form corner-sharing">
    <label>Share with<select value={recipient} onChange={(event) => setRecipient(event.target.value)}>
      {members.map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
    </select></label>
    {error && <p className="feedback error" role="alert">{error}</p>}
    {partner && resolutions && <ShareWith key={partner.id} room={room} partner={partner} resolutions={resolutions} />}
  </div>;
}

export function RoomGame({ room, members }: { room: string; members: Member[] }) {
  const [players, setPlayers] = useState<Player[]>([]);
  const online = players.length ? players : members;
  const corners = anchors(online);
  const own = corners.find((corner) => corner.is_you);
  const [position, setPosition] = useState<Point>({ x: own?.x ?? 50, y: (own?.y ?? 60) + 10 });
  const point = useRef(position);
  const directions = useRef(new Set<Direction>());
  const pointerStart = useRef(new Map<number, number>());
  const [open, setOpen] = useState<Member>();
  const [connectionError, setConnectionError] = useState(false);
  const nearest = corners.find((corner) => Math.hypot(corner.x - position.x, corner.y - position.y) <= 14);
  const interact = useRef<() => void>(() => {});
  interact.current = () => {
    if (nearest) {
      directions.current.clear();
      setOpen(nearest);
    }
  };

  useEffect(() => {
    let frame = 0;
    let previous = 0;
    const animate = (now: number) => {
      const dt = Math.min(now - previous, 40);
      previous = now;
      const keys = directions.current;
      const dx = Number(keys.has('right')) - Number(keys.has('left'));
      const dy = Number(keys.has('down')) - Number(keys.has('up'));
      if (dx || dy) {
        const length = Math.hypot(dx, dy);
        const { x, y } = point.current;
        point.current = {
          x: Math.max(5, Math.min(95, x + dx * dt * .044 / length)),
          y: Math.max(10, Math.min(90, y + dy * dt * .062 / length)),
        };
        setPosition(point.current);
      }
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (open || event.ctrlKey || event.metaKey || event.altKey || (event.target instanceof HTMLElement &&
        (event.target.matches('input, textarea, select') || event.target.isContentEditable))) return;
      const key = event.key.toLowerCase();
      if (key === 'e') { if (!event.repeat) interact.current(); return; }
      const direction = movement[key as keyof typeof movement];
      if (!direction) return;
      event.preventDefault();
      directions.current.add(direction);
    };
    const keyup = (event: KeyboardEvent) => directions.current.delete(movement[event.key.toLowerCase() as keyof typeof movement]);
    const reset = () => directions.current.clear();
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', reset);
      reset();
    };
  }, [open]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function pulse() {
      if (!document.hidden) {
        try {
          const result = await game<Player[]>(room, 'pulse', point.current);
          if (active) { setPlayers(result); setConnectionError(false); }
        } catch { if (active) setConnectionError(true); }
      }
      if (active) timer = setTimeout(pulse, 900);
    }
    void pulse();
    return () => { active = false; clearTimeout(timer); };
  }, [room]);

  function nudge(direction: Direction) {
    const x = point.current.x + (direction === 'right' ? 5 : direction === 'left' ? -5 : 0);
    const y = point.current.y + (direction === 'down' ? 6 : direction === 'up' ? -6 : 0);
    point.current = { x: Math.max(5, Math.min(95, x)), y: Math.max(10, Math.min(90, y)) };
    setPosition(point.current);
  }

  function press(event: PointerEvent<HTMLButtonElement>, direction: Direction) {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerStart.current.set(event.pointerId, performance.now());
    directions.current.add(direction);
  }

  function release(event: PointerEvent<HTMLButtonElement>, direction: Direction) {
    const started = pointerStart.current.get(event.pointerId);
    pointerStart.current.delete(event.pointerId);
    directions.current.delete(direction);
    if (event.type === 'pointerup' && started !== undefined && performance.now() - started < 120) nudge(direction);
  }

  return <section className="room-game" aria-label="Walk around the shared room">
    <div className="game-header">
      <span className="date-line">WASD or arrows to move · E to interact</span>
      <button className="secondary" type="button" onClick={() => own && setOpen(own)}>My sharing</button>
    </div>
    {connectionError && <p className="feedback error" role="status">Live positions are reconnecting…</p>}
    <div className="game-floor" aria-hidden="true">
      <div className="game-window" /><div className="game-mat" />
      {corners.map((corner) => <div key={corner.id} className={nearest?.id === corner.id ? 'game-corner nearby' : 'game-corner'}
        style={mapPosition(corner.x, corner.y, corner.index)}>
        <div className="game-desk"><span /><i /></div><span className="game-corner-name">{corner.is_you ? 'Your corner' : corner.name}</span>
      </div>)}
      {corners.map((corner) => {
        const player = players.find((other) => other.id === corner.id);
        const x = corner.is_you ? position.x : player?.x ?? corner.x;
        const y = corner.is_you ? position.y : player?.y ?? corner.y + 12;
        return <div key={corner.id} className={corner.is_you ? 'game-avatar you' : player?.x != null ? 'game-avatar remote' : 'game-avatar away'}
          style={mapPosition(x, y, corner.index)}>
          <span className="avatar-head" /><span className="avatar-body" /><span className="avatar-feet" />
          <span className="avatar-name">{corner.is_you ? 'You' : player?.x != null ? corner.name : `${corner.name} · away`}</span>
        </div>;
      })}
    </div>
    <div className="game-controls">
      <div className="game-pad" role="group" aria-label="Movement controls">
        {controls.map(({ direction, Icon }) => <button key={direction} type="button" className="secondary" aria-label={`Move ${direction}`}
          onPointerDown={(event) => press(event, direction)}
          onLostPointerCapture={(event) => release(event, direction)}
          onPointerUp={(event) => release(event, direction)}
          onPointerCancel={(event) => release(event, direction)}
          onClick={(event) => { if (event.detail === 0) nudge(direction); }}>
          <Icon size={18} aria-hidden="true" /></button>)}
      </div>
      <div className="game-interact">
        <span className="date-line" aria-live="polite">{nearest ? (nearest.is_you ? 'Your corner' : `${nearest.name}’s corner`) : 'Walk up to a corner'}</span>
        <button className="primary" type="button" disabled={!nearest} onClick={() => interact.current()}>Interact <kbd>E</kbd></button>
      </div>
    </div>
    {open && <RoomDialog title={open.is_you ? 'My corner sharing' : `${open.name}’s corner`} close={() => setOpen(undefined)}>
      {open.is_you ? <MyCorner room={room} members={online.filter((member) => !member.is_you)} />
        : <FriendCorner room={room} partner={open} />}
    </RoomDialog>}
  </section>;
}
