import { useState } from 'react';
import { ArrowRight, Check, GitBranch, ListTodo, LockKeyhole } from 'lucide-react';
import { dateLabel, openDependencies, searchText, urgentFirst, type Entry, type TaskRelation } from './model';
import { entryHref, openEntry } from './navigation';
import { TaskHistory } from './WeeklyReview';

function TaskLink({ task }: { task: Entry }) {
  return <a href={entryHref(task.id)} onClick={(event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openEntry(task.id);
  }}>{task.title}</a>;
}

const relationName = { next: 'Next step', subtask: 'Subtask' } as const;

export function TaskDetails({ task, entries, onToggle, onFollowUp, onLogReason }: {
  task: Entry; entries: Entry[]; onToggle: () => Promise<void>; onFollowUp: (relation: TaskRelation) => void; onLogReason: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const links = entries.filter((entry) => entry.kind === 'task');
  const parent = links.find((entry) => entry.id === task.task_parent_id);
  const children = links.filter((entry) => entry.task_parent_id === task.id);
  const prerequisites = links.filter((entry) => task.depends_on?.includes(entry.id));
  const dependents = links.filter((entry) => entry.depends_on?.includes(task.id));
  const blocked = openDependencies(task, links).length > 0;
  const cannotReopen = task.done && dependents.some((entry) => entry.done);
  return <section className="panel task-workflow" aria-label="Task workflow">
    <div className="section-head"><h2>Workflow</h2><span className="task-points">{task.task_points ? `${task.task_points} points` : 'Unestimated'}</span></div>
    <div className="task-actions">
      <button className="primary" type="button" disabled={busy || blocked || cannotReopen} onClick={async () => {
        setBusy(true);
        try { await onToggle(); } finally { setBusy(false); }
      }}>{task.done ? 'Reopen' : 'Mark done'}</button>
      <button className="secondary" type="button" disabled={!task.done && blocked} onClick={() => onFollowUp('next')}>
        {task.done ? 'Add next step' : 'Complete & add next step'}
      </button>
      <button className="text-button" type="button" onClick={() => onFollowUp('subtask')}>Add subtask</button>
      {!task.done && <button className="text-button" type="button" onClick={onLogReason}>Log reason</button>}
    </div>
    {blocked && <p className="date-line">Blocked until all prerequisites are done.</p>}
    {cannotReopen && <p className="date-line">Reopen the completed dependent tasks first.</p>}
    {task.task_reason && <div className="task-reason"><h3>Last reason left open</h3><p>{task.task_reason}</p></div>}
    {!!task.postponement_count && <details className="task-postponements" onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
      <summary>Postponed {task.postponement_count} {task.postponement_count === 1 ? 'time' : 'times'}</summary>
      {historyOpen && <TaskHistory id={task.id} />}
    </details>}
    {parent && <p className="task-parent">{task.task_relation ? relationName[task.task_relation] : 'Child task'} of <TaskLink task={parent} /></p>}
    <div className="task-relationships">
      {([{ label: 'Prerequisites', tasks: prerequisites }, { label: 'Follow-ups', tasks: children },
        { label: 'Depends on this task', tasks: dependents.filter((entry) => !children.some((child) => child.id === entry.id)) }]).map(({ label, tasks }) =>
        tasks.length > 0 && <div key={label}><h3>{label}</h3><ul className="entries">
          {tasks.map((item) => <li key={item.id}><TaskLink task={item} /><span className="date-line">{item.done ? 'Done' : 'Open'}</span></li>)}
        </ul></div>)}
    </div>
  </section>;
}

function TaskChain({ root, childrenByParent, tasks }: {
  root: Entry; childrenByParent: Map<string, Entry[]>; tasks: Entry[];
}) {
  const children = childrenByParent.get(root.id) ?? [];
  const status = root.done ? 'Done' : openDependencies(root, tasks).length ? 'Blocked' : 'Ready';
  return <li>
    <div className="chain-task"><span><TaskLink task={root} />
      {root.task_relation && <small>{relationName[root.task_relation]}</small>}</span>
      <span className="task-points">{status}</span>
    </div>
    {children.length > 0 && <ul>{children.map((child) =>
      <TaskChain key={child.id} root={child} childrenByParent={childrenByParent} tasks={tasks} />)}</ul>}
  </li>;
}

function nextActions(tasks: Entry[], blocked: Map<string, string[]>) {
  const oldestFirst = (a: Entry, b: Entry) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
  const actionOrder = (a: Entry, b: Entry) => urgentFirst(a, b) ||
    (a.day ?? '9999-12-31').localeCompare(b.day ?? '9999-12-31') || oldestFirst(a, b);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const links = new Map(tasks.map((task) => [task.id, new Set<string>()]));
  for (const task of tasks) {
    const related = [...(task.depends_on ?? []), task.task_parent_id];
    for (const id of related) {
      if (!id || !byId.has(id)) continue;
      links.get(task.id)?.add(id);
      links.get(id)?.add(task.id);
    }
  }
  const visited = new Set<string>();
  const actions: { root: Entry; task: Entry }[] = [];
  for (const task of tasks) {
    if (visited.has(task.id) || !links.get(task.id)?.size) continue;
    const chain: Entry[] = [];
    const pending = [task.id];
    while (pending.length) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      chain.push(byId.get(id)!);
      pending.push(...links.get(id)!);
    }
    const ready = chain.filter((item) => !item.done && !blocked.get(item.id)?.length)
      .sort(actionOrder)[0];
    if (!ready) continue;
    const root = chain.filter((item) => !item.task_parent_id && !item.depends_on?.length).sort(oldestFirst)[0] ?? task;
    actions.push({ root, task: ready });
  }
  return actions.sort((a, b) => actionOrder(a.task, b.task));
}

export function Tasks({ entries }: { entries: Entry[] }) {
  const [view, setView] = useState<'board' | 'chains' | 'next'>('board');
  const [query, setQuery] = useState('');
  const tasks = entries.filter((entry) => entry.kind === 'task');
  const blocked = new Map(tasks.map((task) => [task.id, openDependencies(task, tasks)]));
  const visible = tasks.filter((task) => searchText(`${task.title} ${task.task_reason ?? ''}`).includes(searchText(query)));
  const childrenByParent = new Map<string, Entry[]>();
  for (const task of tasks) {
    if (task.task_parent_id) childrenByParent.set(task.task_parent_id, [...(childrenByParent.get(task.task_parent_id) ?? []), task]);
  }
  const roots = tasks.filter((task) => !task.task_parent_id && childrenByParent.has(task.id));
  const dependencyRows = tasks.filter((task) => task.depends_on?.length);
  const actions = view === 'next' ? nextActions(tasks, blocked) : [];
  const columns = [
    { name: 'Ready', icon: ListTodo, tasks: visible.filter((task) => !task.done && !blocked.get(task.id)?.length).sort(urgentFirst) },
    { name: 'Blocked', icon: LockKeyhole, tasks: visible.filter((task) => !task.done && blocked.get(task.id)?.length).sort(urgentFirst) },
    { name: 'Done', icon: Check, tasks: visible.filter((task) => task.done) },
  ];
  return <>
    <header className="view-heading"><h1>Tasks</h1>
      <div className="task-actions" role="group" aria-label="Task view">
        <button className="secondary" type="button" aria-pressed={view === 'board'} onClick={() => setView('board')}>Board</button>
        <button className="secondary" type="button" aria-pressed={view === 'chains'} onClick={() => setView('chains')}><GitBranch size={16} aria-hidden="true" /> Chains</button>
        <button className="secondary" type="button" aria-pressed={view === 'next'} onClick={() => setView('next')}>Next actions</button>
      </div>
    </header>
    {view === 'next' ? <section className="panel" aria-label="Next actions">
      <div className="section-head"><h2>One next action per chain</h2><span className="task-points">{actions.length}</span></div>
      {actions.length ? <ul className="entries review-entries">{actions.map(({ root, task }) => <li className="next-action" key={root.id}>
        <div>
          {root.id !== task.id && <p className="date-line">{root.title}</p>}
          <TaskLink task={task} />
          {task.task_urgent && <span className="urgent-badge">Urgent</span>}
        </div>
        <span className="date-line">{[
          task.day ? `Due ${dateLabel(task.day, { day: 'numeric', month: 'short' })}` : 'No deadline',
          task.task_points && `${task.task_points} pts`,
        ].filter(Boolean).join(' · ')}</span>
      </li>)}</ul> : <p className="empty">No linked tasks are ready.</p>}
    </section> : view === 'chains' ? <div className="task-chain-layout">
      <section className="panel task-chains" aria-label="Task chains">
        <h2>Follow-up chains</h2>
        {roots.length ? <ul>{roots.map((root) => <TaskChain key={root.id} root={root} tasks={tasks} childrenByParent={childrenByParent} />)}</ul>
          : <p className="empty">Add a next step or subtask to start a chain.</p>}
      </section>
      <section className="panel task-chains" aria-label="Dependencies">
        <h2>Dependencies</h2>
        {dependencyRows.length ? <ul>{dependencyRows.map((task) => <li key={task.id}>
          <div className="chain-task"><TaskLink task={task} /><span className="task-points">Requires</span></div>
          <ul>{tasks.filter((item) => task.depends_on?.includes(item.id)).map((item) => <li key={item.id}>
            <div className="chain-task"><TaskLink task={item} /><span className="task-points">{item.done ? 'Done' : 'Open'}</span></div>
          </li>)}</ul>
        </li>)}</ul> : <p className="empty">Tasks with prerequisites will appear here.</p>}
      </section>
    </div> : <>
      <label className="search-field"><input type="search" value={query} aria-label="Filter tasks" placeholder="Filter tasks"
        onChange={(event) => setQuery(event.target.value)} /></label>
      <div className="task-board">{columns.map(({ name, icon: Icon, tasks: column }) => <section className="panel task-column" key={name} aria-label={name}>
        <div className="section-head"><h2><Icon size={18} aria-hidden="true" />{name}</h2><span className="task-points">{column.length}</span></div>
        {column.length ? <ul className="entries">{column.map((task) => <li className="task-card" key={task.id}>
          <div className="task-card-title"><TaskLink task={task} />{task.task_points && <span className="task-points">{task.task_points} pts</span>}</div>
          {task.task_urgent && !task.done && <span className="urgent-badge">Urgent</span>}
          <p className="date-line">{task.day ? `Due ${dateLabel(task.day, { day: 'numeric', month: 'short' })}` : 'No deadline'}</p>
          {!!task.postponement_count && <p className="date-line overdue">Postponed {task.postponement_count}×</p>}
          {task.task_reason && !task.done && <p className="task-card-reason">{task.task_reason}</p>}
          {!!blocked.get(task.id)?.length && <p className="task-blocked"><ArrowRight size={14} aria-hidden="true" />
            <span>Waiting on {blocked.get(task.id)?.map((id) => tasks.find((item) => item.id === id)?.title ?? 'a prerequisite').join(', ')}</span>
          </p>}
        </li>)}</ul> : <p className="empty">No tasks here.</p>}
      </section>)}</div>
    </>}
  </>;
}
