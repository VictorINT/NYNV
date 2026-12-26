import { useEffect, useState } from 'react';
import { Activity, Footprints, HeartPulse, Moon } from 'lucide-react';
import { connectHealth, disconnectHealth, healthReport } from './api';
import { dateLabel, locale, type HealthDay, type HealthReport } from './model';

const metricDefinitions = [
  { field: 'steps', label: 'Average steps', column: 'Steps', permission: 'activity', icon: Footprints, unit: 'per recorded day' },
  { field: 'sleepMinutes', label: 'Average sleep', column: 'Sleep', permission: 'sleep', icon: Moon, unit: 'per recorded day' },
  { field: 'restingBpm', label: 'Resting heart rate', column: 'Resting HR', permission: 'resting', icon: HeartPulse, unit: 'average bpm' },
  { field: 'activities', label: 'Recorded activities', column: 'Activity', permission: 'activity', icon: Activity, unit: 'total' },
] as const;

type Metric = typeof metricDefinitions[number]['field'];

function display(field: Metric, value: number | null) {
  if (value === null) return '—';
  if (field === 'sleepMinutes') {
    const minutes = Math.round(value);
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }
  return Math.round(value).toLocaleString(locale);
}

function aggregate(days: HealthDay[], field: Metric) {
  const values = days.flatMap((day) => day[field] === null ? [] : [day[field]]);
  if (!values.length) return null;
  const sum = values.reduce((total, value) => total + value, 0);
  return field === 'activities' ? sum : sum / values.length;
}

export function HealthDashboard() {
  const [report, setReport] = useState<HealthReport | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState(0);

  useEffect(() => {
    const url = new URL(location.href);
    const result = url.searchParams.get('health');
    if (!result) return;
    url.searchParams.delete('health');
    history.replaceState(history.state, '', url);
    if (result === 'denied') setNotice('Google Health access was not granted.');
    if (result === 'account') setNotice('Use the same Google account that owns this organizer and is connected to Google Health.');
    if (result === 'failed') setNotice('Google Health could not be connected. Try again.');
  }, []);

  useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    healthReport().then((result) => { if (active) setReport(result); })
      .catch((problem: Error) => { if (active) setError(problem.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [request]);

  async function changeConnection(action: 'connect' | 'disconnect') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (action === 'connect') await connectHealth();
      else setReport(await disconnectHealth());
    } catch (problem) {
      setError((problem as Error).message);
    } finally { setBusy(false); }
  }

  const connected = report?.status === 'connected' ? report : null;
  const missingPermissions = connected && Object.values(connected.permissions).includes(false);
  return <section className="panel health-panel" aria-labelledby="google-health-title" aria-busy={busy}>
    <div className="section-head health-head">
      <div><h2 id="google-health-title">Google Health</h2><p className="date-line">Fitbit and Google wearable data · Read-only</p></div>
      {connected && <div className="health-actions">
        <button className="secondary" disabled={busy} onClick={() => setRequest(request + 1)}>Refresh</button>
        <button className="text-button" disabled={busy} onClick={() => void changeConnection('disconnect')}>Disconnect</button>
      </div>}
    </div>
    {notice && <p className="feedback" role="status">{notice}</p>}
    {error && <div className="feedback error page-error" role="alert"><span>{error}</span>
      <button className="secondary" disabled={busy} onClick={() => setRequest(request + 1)}>Retry</button></div>}
    {!report && busy && <p className="empty" role="status">Checking Google Health…</p>}
    {report?.status === 'unconfigured' && <p className="empty">Google Health setup is required before you can connect.</p>}
    {(report?.status === 'disconnected' || report?.status === 'expired') && <div className="health-connect">
      <p className="empty">{report.status === 'expired'
        ? 'Google Health access expired. Reconnect to load your Fitbit data again.'
        : 'Connect your Google Health account to see a seven-day summary of steps, sleep, resting heart rate and activities from your wearable.'}</p>
      <button className="primary" disabled={busy} onClick={() => void changeConnection('connect')}>
        {report.status === 'expired' ? 'Reconnect Google Health' : 'Connect Google Health'}
      </button>
    </div>}
    {connected && <>
      {missingPermissions && <div className="feedback health-permissions">
        <span>Some metrics were not shared.</span>
        <button className="text-button" disabled={busy} onClick={() => void changeConnection('connect')}>Manage access</button>
      </div>}
      <dl className="health-metrics">
        {metricDefinitions.map(({ field, label, icon: Icon, permission, unit }) => <div key={field}>
          <dt><Icon size={16} aria-hidden="true" />{label}</dt>
          <dd><strong>{display(field, aggregate(connected.days, field))}</strong>
            <span>{connected.permissions[permission] ? unit : 'Not shared'}</span></dd>
        </div>)}
      </dl>
      <table className="health-table">
        <caption>Last 7 complete days</caption>
        <thead><tr><th scope="col">Date</th>{metricDefinitions.map(({ field, column }) => <th scope="col" key={field}>{column}</th>)}</tr></thead>
        <tbody>{connected.days.map((day) => <tr key={day.date}>
          <th scope="row">{dateLabel(day.date, { day: 'numeric', month: 'short' })}</th>
          {metricDefinitions.map(({ field }) => <td key={field}>{display(field, day[field])}</td>)}
        </tr>)}</tbody>
      </table>
    </>}
  </section>;
}
