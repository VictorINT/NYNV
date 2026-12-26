import { useState } from 'react';
import { CalendarDays, ChevronDown, ChevronRight, ExternalLink, Trophy } from 'lucide-react';
import { calendarEventHref, dateLabel, dateOf, orderScheduled, sportLabels, sportOf, timeLabel, type Entry, type Sport } from './model';
import { entryHref, openEntry } from './navigation';
import { EntryList } from './views';

function SportsList({ entries }: { entries: Entry[] }) {
  return <ul className="entries sports-list">{entries.map((entry) => {
    const start = entry.starts_at!;
    const day = dateOf(entry)!;
    return <li className="sports-item" key={entry.id}>
      <time className="sports-date" dateTime={day}>
        <span>{dateLabel(day, { month: 'short' })}</span><b>{dateLabel(day, { day: 'numeric' })}</b>
      </time>
      <div className="sports-item-body">
        <p className="sport-label">{sportLabels[sportOf(entry)!]}</p>
        <a className="sports-title" href={entryHref(entry.id)} onClick={(event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          openEntry(entry.id);
        }}>{entry.title}<ChevronRight size={17} aria-hidden="true" /></a>
        <time className="sports-time" dateTime={start}>{dateLabel(day, { weekday: 'short' })} · {timeLabel(start)} Bucharest</time>
        <div className="sports-links">
          <a className="text-button" href={calendarEventHref(entry)} aria-label={`Open ${entry.title} in calendar`}>
            <CalendarDays size={16} aria-hidden="true" /> Calendar
          </a>
          {entry.source_url && <a className="text-button" href={entry.source_url} target="_blank" rel="noreferrer"
            aria-label={`Open source for ${entry.title}`}>
            <ExternalLink size={15} aria-hidden="true" /> Source
          </a>}
        </div>
      </div>
    </li>;
  })}</ul>;
}

const primarySports = ['football', 'tennis', 'f1'] as const;

export function Watchlist({ entries, onToggle }: {
  entries: Entry[]; onToggle: (entry: Entry) => Promise<void>;
}) {
  const [filter, setFilter] = useState<Sport | 'all'>('all');
  const sports = entries.filter((entry) => sportOf(entry) !== null);
  const filters = sports.some((entry) => sportOf(entry) === 'other') ? [...primarySports, 'other' as const] : primarySports;
  const active = filter === 'all' || filters.some((sport) => sport === filter) ? filter : 'all';
  const matching = sports.filter((entry) => active === 'all' || sportOf(entry) === active).sort(orderScheduled);
  const now = Date.now();
  const upcoming = matching.filter(({ starts_at }) => Date.parse(starts_at!) >= now);
  const past = matching.filter(({ starts_at }) => Date.parse(starts_at!) < now).reverse();
  return <>
    <header className="view-heading"><h1>Watchlist</h1></header>
    <div className="watchlist-layout">
      <section className="panel" aria-labelledby="sports-watchlist-title">
        <header className="sports-head">
          <h2 id="sports-watchlist-title"><Trophy size={21} aria-hidden="true" />Sports</h2>
          <div className="sports-filters" role="group" aria-label="Filter by sport">
            {(['all', ...filters] as const).map((sport) => <button key={sport} type="button" className="sports-filter"
              aria-pressed={active === sport} onClick={() => setFilter(sport)}>
              {sport === 'all' ? 'All' : sportLabels[sport]}
            </button>)}
          </div>
        </header>
        <h3 className="sports-section-title">Upcoming</h3>
        {upcoming.length ? <SportsList entries={upcoming} /> : <p className="empty">
          {sports.length ? 'No upcoming events for this selection.' :
            'No sports events yet. Ask ChatGPT to save an announced match or race through your organizer plugin.'}
        </p>}
        {past.length > 0 && <details className="sports-history">
          <summary>Past events <span>({past.length})</span><ChevronDown size={17} aria-hidden="true" /></summary>
          <SportsList entries={past} />
        </details>}
      </section>
      <section className="panel" aria-labelledby="to-watch-title">
        <h2 id="to-watch-title">To watch</h2>
        <EntryList entries={entries.filter((entry) => entry.kind === 'watch')} onToggle={onToggle} empty="No titles saved yet." />
      </section>
    </div>
  </>;
}
