import { useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import { ChevronLeft, ChevronRight, ExternalLink, FileText } from 'lucide-react';
import { startupIdeas, startupIdea, type StartupIdea, type StartupSummary } from './api';

const base = '#startups';

export function StartupIdeas({ id, documentIndex }: { id: string; documentIndex?: string }) {
  const [results, setResults] = useState<{ list: StartupSummary[] } | { idea: StartupIdea | null } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const load = () => {
      const request = id ? startupIdea(id).then((idea) => ({ idea })) : startupIdeas().then((list) => ({ list }));
      request.then((data) => {
        if (active) { setResults(data); setError(''); }
      }).catch(() => { if (active) setError('Could not load startup ideas.'); });
    };
    load();
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { active = false; document.removeEventListener('visibilitychange', onVisible); };
  }, [id, attempt]);

  const idea = results && 'idea' in results ? results.idea : null;
  const list = results && 'list' in results ? results.list : null;
  const item = documentIndex && /^\d+$/.test(documentIndex) ? idea?.documents[Number(documentIndex) - 1] : undefined;
  const ideaHref = `${base}/${id}`;
  return <>
    {id && <a className="text-button back" href={documentIndex ? ideaHref : base}>
      <ChevronLeft size={17} /> {documentIndex ? 'Back to idea' : 'Startup Ideas'}
    </a>}
    <header className="view-heading"><h1>{item?.title ?? (documentIndex ? 'Document' : idea?.title ?? 'Startup Ideas')}</h1></header>
    {error && <div className="feedback error page-error" role="alert">
      <span>{error}</span><button className="secondary" onClick={() => {
        setError(''); setAttempt((value) => value + 1);
      }}>Retry</button>
    </div>}
    {!results && !error && <p className="empty" role="status">Loading startup ideas…</p>}
    {list && <section aria-label="Saved ideas">
      {list.length ? <ul className="entries startup-list startup-cards">{list.map((record) => <li key={record.id}>
        <a className="startup-link" href={`${base}/${record.id}`}>
          <div className="startup-card-copy"><h2>{record.title}</h2><p>{record.summary}</p>
            <span className="startup-document-count"><FileText size={15} aria-hidden="true" />
              {record.document_count} {record.document_count === 1 ? 'document' : 'documents'}</span></div>
          <ChevronRight size={18} aria-hidden="true" />
        </a>
      </li>)}</ul> : <p className="panel empty startup-empty">No ideas yet. Ask ChatGPT to save a startup idea and its documents to your organizer.</p>}
    </section>}
    {idea && !documentIndex && <section className="panel startup-overview">
      <p className="startup-summary">{idea.summary}</p>
      <h2>Documents</h2>
      {idea.documents.length ? <ul className="entries startup-list">{idea.documents.map((doc, index) => <li key={index}>
        <a className="startup-link" href={`${ideaHref}/${index + 1}`}>
          <FileText size={18} aria-hidden="true" /><strong>{doc.title}</strong><ChevronRight size={18} aria-hidden="true" />
        </a>
      </li>)}</ul> : <p className="empty">No documents for this idea yet.</p>}
    </section>}
    {item && <article className="panel startup-document">
      {item.body && <div className="startup-document-text"><Markdown
        skipHtml
        disallowedElements={['img']}
        components={{ h1: ({ children }) => <h2>{children}</h2> }}
      >{item.body}</Markdown></div>}
      {item.url && <a className="secondary" href={item.url} target="_blank" rel="noreferrer">
        Open original document <ExternalLink size={16} aria-hidden="true" />
      </a>}
    </article>}
    {results && id && (!idea || (documentIndex && !item)) && <p className="empty">
      {idea ? 'Document not found.' : 'Startup idea not found.'}
    </p>}
  </>;
}
