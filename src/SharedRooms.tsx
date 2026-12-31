import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ChevronLeft, Clipboard, Plus } from 'lucide-react';
import { client } from './api';
import { RoomDialog, RoomDirectory, RoomGame, useGardenMode, type RoomMember } from './RoomGame';

type RoomSummary = { id: string; title: string; goal: string };
type Invitation = Pick<RoomSummary, 'id' | 'title'>;
type RoomList = { rooms: RoomSummary[]; invites: Invitation[] };
type Room = (Invitation & { status: 'invited' }) | (RoomSummary & {
  status: 'member'; is_owner: boolean; pending: string[]; members: RoomMember[];
});

const roomPath = '#domenii/rooms';
const roomHref = (id: string) => `${roomPath}/${id}`;

async function requestRoom<T>(action: string, payload: object = {}): Promise<T> {
  const { data, error } = await client!.rpc('organizer_rooms', { action, payload });
  if (error?.code === '42501') throw new Error('This room or invitation is unavailable to your Google account.');
  if (error?.code === 'P0001') throw new Error(error.message);
  if (error) throw new Error('Could not complete the room request. Try again.');
  return data as T;
}

function RoomError({ error, retry }: { error: string; retry?: () => void }) {
  return <div className="feedback error page-error" role="alert">
    <span>{error}</span>{retry && <button className="secondary" type="button" onClick={retry}>Retry</button>}
  </div>;
}

export function SharedRooms({ id }: { id?: string }) {
  const [rooms, setRooms] = useState<RoomList>();
  const [room, setRoom] = useState<Room>();
  const [error, setError] = useState('');
  const [request, setRequest] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const garden = useGardenMode();
  const createRequest = useRef<{ key: string; id: string }>();
  const inviteForm = useRef<HTMLFormElement>(null);

  function reload() { setRequest((value) => value + 1); }

  useEffect(() => {
    let active = true;
    setError('');
    setRefreshing(true);
    const load = id ? requestRoom<Room>('get', { room_id: id }).then((result) => { if (active) setRoom(result); })
      : requestRoom<RoomList>('list').then((result) => { if (active) setRooms(result); });
    load.catch((problem: Error) => {
      if (!active) return;
      setRoom(undefined);
      setRooms(undefined);
      setError(problem.message);
    }).finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [id, request]);

  async function mutate<T>(action: string, payload: object, success: (result: T) => void) {
    setBusy(true);
    setError('');
    setNotice('');
    const from = location.hash;
    try {
      const result = await requestRoom<T>(action, payload);
      if (location.hash === from) success(result);
    } catch (problem) {
      setError((problem as Error).message);
    } finally { setBusy(false); }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title')).trim();
    const goal = String(form.get('goal')).trim();
    if (!title || !goal) { setError('Enter a room name and goal.'); return; }
    const key = JSON.stringify([title, goal]);
    if (createRequest.current?.key !== key) createRequest.current = { key, id: crypto.randomUUID() };
    void mutate<string>('create', { room_id: createRequest.current.id, title, goal }, (roomId) => { location.hash = roomHref(roomId); });
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email')).trim();
    void mutate('invite', { room_id: id, email }, () => {
      inviteForm.current?.reset();
      setNotice('Invitation added. Copy the room link to send it.');
      reload();
    });
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(location.href);
      setNotice('Room link copied.');
    } catch {
      setNotice('Copy the room link from your browser’s address bar.');
    }
  }

  const disabled = busy || refreshing;
  if (!id) return <>
    <header className="view-heading">
      <h1>Shared rooms</h1>
      <button className="primary" type="button" disabled={disabled || !rooms} aria-expanded={adding}
        onClick={() => setAdding((open) => !open)}><Plus size={18} aria-hidden="true" /> New room</button>
    </header>
    {error && <RoomError error={error} retry={!rooms ? reload : undefined} />}
    {!rooms && !error && <p className="empty" role="status">Loading rooms…</p>}
    {adding && <form className="panel form room-create" onSubmit={create} aria-label="Create a room">
      <fieldset disabled={disabled}>
        <label>Room name<input name="title" maxLength={100} required /></label>
        <label>Shared goal<textarea name="goal" maxLength={500} required rows={2} /></label>
        <button className="primary" type="submit">{busy ? 'Creating…' : 'Create room'}</button>
      </fieldset>
    </form>}
    {rooms && <>
      {rooms.invites.length > 0 && <section className="room-invitations" aria-labelledby="room-invitations-title">
        <h2 id="room-invitations-title">Invitations</h2>
        <ul className="entries room-cards">{rooms.invites.map((invitation) => <li key={invitation.id}>
          <a className="panel room-card" href={roomHref(invitation.id)}>
            <strong>{invitation.title}</strong><span className="date-line">Review invitation</span>
            <ArrowRight size={18} aria-hidden="true" />
          </a>
        </li>)}</ul>
      </section>}
      {rooms.rooms.length ? <ul className="entries room-cards">{rooms.rooms.map((item) => <li key={item.id}>
        <a className="panel room-card" href={roomHref(item.id)}>
          <strong>{item.title}</strong><span className="date-line">{item.goal}</span><ArrowRight size={18} aria-hidden="true" />
        </a>
      </li>)}</ul> : <div className="panel"><p className="empty">Create a room to track a goal with friends.</p></div>}
    </>}
  </>;

  if (room?.status === 'member') return <div className="room-visit" data-garden={garden || undefined}>
    <header className="room-visit-header">
      <a className="text-button room-return" href={roomPath}><ChevronLeft size={17} aria-hidden="true" /> Shared rooms</a>
      <div className="room-visit-title"><h1>{room.title}</h1><p>{room.goal}</p></div>
      {room.is_owner ? <button className="secondary room-invite" type="button" onClick={() => setShowInvite(true)}>Invite</button>
        : <button className="text-button room-invite" type="button" onClick={() => setConfirmLeave(true)}>Leave</button>}
    </header>
    {error && !showInvite && !confirmLeave && <RoomError error={error} />}
    {garden ? <RoomGame room={room.id} members={room.members} /> : <RoomDirectory room={room.id} members={room.members} />}
    {showInvite && <RoomDialog title="Invite a friend" close={() => { setShowInvite(false); setError(''); setNotice(''); }}>
      <p className="date-line">Use their Google email for the organizer.</p>
      {error && <RoomError error={error} />}
      <form ref={inviteForm} className="form room-form" onSubmit={invite}>
        <fieldset disabled={disabled}>
          <label>Google email<input name="email" type="email" maxLength={254} required autoComplete="email" /></label>
          <button className="secondary" type="submit">Add invitation</button>
        </fieldset>
      </form>
      {room.pending.length > 0 && <>
        <h3 className="room-pending-title">Pending invitations</h3>
        <ul className="entries room-pending">{room.pending.map((email) => <li key={email}>
          <span>{email}</span><button className="text-button" type="button" disabled={disabled} aria-label={`Cancel invitation for ${email}`}
            onClick={() => void mutate('cancel_invite', { room_id: id, email }, reload)}>Cancel</button>
        </li>)}</ul>
        <button className="secondary" type="button" onClick={() => void copyLink()}><Clipboard size={16} aria-hidden="true" /> Copy room link</button>
      </>}
      {notice && <p className="date-line" role="status">{notice}</p>}
    </RoomDialog>}
    {confirmLeave && <RoomDialog title="Leave room?" close={() => { setConfirmLeave(false); setError(''); }}>
      <p className="date-line">Leaving ends access to the room and removes your sharing settings for it.</p>
      {error && <RoomError error={error} />}
      <div className="task-actions room-form">
        <button type="button" className="secondary" disabled={disabled} onClick={() =>
          void mutate('leave', { room_id: id }, () => { location.hash = roomPath; })}>Confirm leave</button>
        <button type="button" className="text-button" onClick={() => setConfirmLeave(false)}>Cancel</button>
      </div>
    </RoomDialog>}
  </div>;

  return <>
    <a className="text-button back" href={roomPath}><ChevronLeft size={17} aria-hidden="true" /> Shared rooms</a>
    {error && <RoomError error={error} retry={!room ? reload : undefined} />}
    {!room && !error && <p className="empty" role="status">Loading room…</p>}
    {room?.status === 'invited' && <section className="panel room-join" aria-labelledby="room-join-title">
      <h1 id="room-join-title">{room.title}</h1>
      <p>You’re invited to join this room. In this room, you choose what to share from your corner.</p>
      <div className="task-actions">
        <button className="primary" type="button" disabled={disabled} onClick={() =>
          void mutate('accept', { room_id: id }, reload)}>Accept invitation</button>
        <button className="secondary" type="button" disabled={disabled} onClick={() =>
          void mutate('decline', { room_id: id }, () => { location.hash = roomPath; })}>Decline</button>
      </div>
    </section>}
  </>;
}
