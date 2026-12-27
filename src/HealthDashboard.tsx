import { useEffect, useState } from 'react';
import { Footprints, HeartPulse, Moon } from 'lucide-react';
import { connectHealth, disconnectHealth, healthReport } from './api';
import { dateLabel, locale, type HealthDay, type HealthReport } from './model';

const metricDefinitions = [
  { field: 'sleepMinutes', label: 'Sleep', permission: 'sleep', icon: Moon, unit: 'average per recorded night', unitShort: '' },
  { field: 'steps', label: 'Steps', permission: 'activity', icon: Footprints, unit: 'average per recorded day', unitShort: '' },
  { field: 'restingBpm', label: 'Resting heart rate', permission: 'resting', icon: HeartPulse, unit: 'average at rest', unitShort: ' bpm' },
] as const;

type Definition = typeof metricDefinitions[number];
type Metric = Definition['field'];

function display(field: Metric, value: number) {
  if (field === 'sleepMinutes') {
    const minutes = Math.round(value);
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }
  return Math.round(value).toLocaleString(locale);
}

function HealthToday({ report }: { report: Extract<HealthReport, { status: 'connected' }> }) {
  const { today, permissions } = report;
  if (!today) return null;
  return <section className="health-today" aria-labelledby="health-today-title">
    <div className="section-head">
      <h3 id="health-today-title">Today</h3>
      <time className="health-unit" dateTime={today.date}>{dateLabel(today.date, { weekday: 'short', day: 'numeric', month: 'short' })}</time>
    </div>
    <dl className="health-today-metrics">
      {metricDefinitions.map(({ field, label, icon: Icon, permission, unitShort }) => {
        const value = field === 'sleepMinutes' ? today.lastNightSleepMinutes : today[field];
        return <div key={field} className={`health-chart-${field}`}>
          <dt><Icon size={18} aria-hidden="true" />{field === 'sleepMinutes' ? 'Last night’s sleep' : label}</dt>
          <dd>{!permissions[permission] ? <span>Not shared</span> : value === null ? <span>No data yet</span>
            : <>{display(field, value)}<small>{unitShort}</small></>}</dd>
        </div>;
      })}
    </dl>
  </section>;
}

function HealthChart({ metric, days, shared }: { metric: Definition; days: HealthDay[]; shared: boolean }) {
  const { field, label, icon: Icon, unit, unitShort } = metric;
  const values = days.flatMap((day) => day[field] === null ? [] : [day[field]]);
  const peak = Math.max(0, ...values);
  const heart = field === 'restingBpm';
  const low = heart && values.length ? Math.max(0, Math.floor((Math.min(...values) - 4) / 5) * 5) : 0;
  const high = heart ? Math.ceil((peak + 4) / 5) * 5 :
    field === 'sleepMinutes' ? Math.max(480, Math.ceil(peak / 60) * 60) : Math.max(1000, Math.ceil(peak / 1000) * 1000);
  const average = values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
  return <section className={`health-chart health-chart-${field}`} aria-label={label}>
    <h3><Icon size={19} aria-hidden="true" />{label}</h3>
    <p className="health-value">{shared && average !== null
      ? <>{display(field, average)}<small>{unitShort}</small></> : '—'}</p>
    <p className="health-unit">{shared ? unit : 'Not shared'}</p>
    {!shared || !values.length ? <p className="health-chart-empty">{shared ? 'No data this week' : 'Access needed'}</p>
      : <ol className="health-plot" aria-label={`Daily ${label.toLowerCase()}`}>
        {days.map((day) => {
          const value = day[field];
          const position = value === null ? 0 : (value - low) / (high - low) * 100;
          const dayName = dateLabel(day.date, { weekday: 'long', day: 'numeric', month: 'long' });
          const hint = `${dayName}: ${value === null ? 'No data' : display(field, value) + unitShort}`;
          return <li key={day.date} title={hint}>
            <span className="sr-only">{hint}</span>
            <div className="health-slot" aria-hidden="true">
              {value === null ? <span className="health-gap" /> : <span className={heart ? 'health-point' : 'health-bar'}
                style={heart ? { bottom: `${position}%` } : { height: `${position}%` }} />}
            </div>
            <time dateTime={day.date} aria-hidden="true">{dateLabel(day.date, { weekday: 'short' })}</time>
          </li>;
        })}
      </ol>}
  </section>;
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
        : 'Connect your Google Health account to see today’s data and a seven-day summary of sleep, steps and resting heart rate from your wearable.'}</p>
      <button className="primary" disabled={busy} onClick={() => void changeConnection('connect')}>
        {report.status === 'expired' ? 'Reconnect Google Health' : 'Connect Google Health'}
      </button>
    </div>}
    {connected && <>
      {missingPermissions && <div className="feedback health-permissions">
        <span>Some metrics were not shared.</span>
        <button className="text-button" disabled={busy} onClick={() => void changeConnection('connect')}>Manage access</button>
      </div>}
      <HealthToday report={connected} />
      <h3 className="health-period">Last 7 complete days</h3>
      <div className="health-charts">
        {metricDefinitions.map((metric) => <HealthChart key={metric.field} metric={metric}
          days={[...connected.days].sort((a, b) => a.date.localeCompare(b.date))} shared={connected.permissions[metric.permission]} />)}
      </div>
      {connected.days.some((day) => metricDefinitions.some(({ field, permission }) => connected.permissions[permission] && day[field] === null)) &&
        <p className="health-legend">Dashes indicate days with no data.</p>}
    </>}
  </section>;
}
