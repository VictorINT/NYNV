import { Temporal } from '@js-temporal/polyfill';
import { ArrowUpRight, Flag, Plus } from 'lucide-react';
import { dateLabel, domainLabel, entryNotes, entryTitle, locale, type Snapshot } from './model';
import { entryHref, openEntry } from './navigation';

const firstDay = Temporal.PlainDate.from('2027-01-01');
const lastDay = firstDay.add({ years: 1 });
const yearDays = firstDay.daysInYear;
const months = Array.from({ length: 12 }, (_, index) => {
  const start = firstDay.add({ months: index });
  return { start, label: dateLabel(start.toString(), { month: 'short' }).slice(0, 3) };
});
const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });

function YearTimeline({ today }: { today: Temporal.PlainDate }) {
  const elapsed = Math.max(0, Math.min(yearDays, firstDay.until(today).days));
  const current = Temporal.PlainDate.compare(today, firstDay) >= 0 && Temporal.PlainDate.compare(today, lastDay) < 0;
  const before = Temporal.PlainDate.compare(today, firstDay) < 0;
  const untilStart = before ? today.until(firstDay).days : 0;
  const ratio = elapsed / yearDays;

  return <section className="panel year-timeline" aria-labelledby="year-timeline-title">
    <div className="year-timeline-head">
      <div>
        <h2 id="year-timeline-title">Time elapsed</h2>
        <p className="year-percent">{percent.format(ratio)}</p>
      </div>
      <dl className="year-totals">
        <div><dt>Days passed</dt><dd>{elapsed}</dd></div>
        <div><dt>Days left</dt><dd>{yearDays - elapsed}</dd></div>
      </dl>
    </div>
    <div className="year-months" role="progressbar" aria-label="2027 days elapsed"
      aria-valuemin={0} aria-valuemax={yearDays} aria-valuenow={elapsed} aria-valuetext={`${elapsed} of ${yearDays} days elapsed`}>
      {months.map(({ start, label }) => {
        const filled = Math.max(0, Math.min(start.daysInMonth, start.until(today).days));
        const active = current && start.month === today.month;
        return <div key={start.month} className={active ? 'year-month current' : 'year-month'}
          style={{ flexGrow: start.daysInMonth }} aria-hidden="true">
          <div className="year-month-track"><span style={{ width: `${100 * filled / start.daysInMonth}%` }} /></div>
          <span className="year-month-label">{label}</span>
        </div>;
      })}
    </div>
    <p className="year-current date-line">
      {before ? `${untilStart} ${untilStart === 1 ? 'day' : 'days'} until 2027 begins`
        : current ? <>As of <time dateTime={today.toString()}>{dateLabel(today.toString())}</time> · Bucharest</>
        : '2027 is complete'}
    </p>
  </section>;
}

export function YearOverview({ data, today, onAdd }: { data: Snapshot; today: Temporal.PlainDate; onAdd: () => void }) {
  const resolutions = data.entries.filter((entry) => entry.kind === 'resolution');
  const domains = new Map(data.domains.map((domain) => [domain.id, domain]));

  return <>
    <header className="view-heading year-heading"><h1>2027 Overview</h1></header>
    <YearTimeline today={today} />
    <section className="year-resolutions" aria-labelledby="year-resolutions-title">
      <div className="section-head">
        <h2 id="year-resolutions-title">Resolutions <span className="task-points">{resolutions.length}</span></h2>
        <button className="primary" type="button" onClick={onAdd}><Plus size={18} aria-hidden="true" /> Add resolution</button>
      </div>
      {resolutions.length ? <ul className="entries year-resolution-grid">
        {resolutions.map((entry) => {
          const domain = entry.domain_id ? domains.get(entry.domain_id) : undefined;
          const notes = entryNotes(entry);
          return <li key={entry.id}>
            <a className="panel year-resolution" href={entryHref(entry.id)} onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              openEntry(entry.id);
            }}>
              <span className="year-resolution-area"><Flag size={14} aria-hidden="true" />{domain ? domainLabel(domain) : 'General'}</span>
              <h3>{entryTitle(entry)}</h3>
              {notes && <p>{notes}</p>}
              <ArrowUpRight className="year-resolution-arrow" size={18} aria-hidden="true" />
            </a>
          </li>;
        })}
      </ul> : <div className="panel"><p className="empty">No resolutions yet.</p></div>}
    </section>
  </>;
}
