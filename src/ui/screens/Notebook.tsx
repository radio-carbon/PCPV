import { useMemo, useState } from 'react';
import { RESOLVE_AFTER } from '../../core/engine/progress.ts';
import { useApp } from '../app.tsx';
import { Icon } from '../icons.tsx';
import { Empty, fmtDate, PageHead, Segmented, Sentence } from '../components.tsx';

export function Notebook() {
  const app = useApp();
  const [filter, setFilter] = useState<'open' | 'resolved' | 'all' | 'archived'>('open');
  const [q, setQ] = useState('');
  // Mistakes on entries that left the active database: kept as history, never re-asked.
  const archived = useMemo(() => app.archive.flatMap((a) => (a.kind === 'mistake' && a.mistake ? [a.mistake] : [])), [app.archive]);
  const termOf = (id: string) => app.index.byId.get(id)?.term ?? app.index.retiredById.get(id)?.term ?? id;
  const list = useMemo(() => {
    const words = q.trim().toLowerCase();
    return [...(filter === 'archived' ? archived : app.mistakes)]
      .filter((m) => (filter === 'all' || filter === 'archived' ? true : filter === 'open' ? !m.resolved : m.resolved))
      .filter((m) => !words || `${m.prompt} ${m.given} ${m.expected} ${termOf(m.entryId)}`.toLowerCase().includes(words))
      .sort((a, b) => b.lastMissed - a.lastMissed);
  }, [app.mistakes, archived, filter, q]);
  const open = app.mistakes.filter((m) => !m.resolved).length;

  return (
    <div className="page">
      <PageHead
        eyebrow="Mistake Notebook"
        title={`${open} open mistake${open === 1 ? '' : 's'}`}
        lead={`Every wrong answer is kept here with its context. A mistake is resolved only by demonstrated improvement: ${RESOLVE_AFTER} correct answers on that construction since the miss, at least one on a later day. It cannot be dismissed by hand.`}
        actions={
          <button className="btn primary lg" disabled={!open} onClick={() => app.start('notebook')}>
            <Icon name="play" size={18} /> Re-attempt open mistakes
          </button>
        }
      />
      <div className="row between">
        <Segmented
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[{ value: 'open' as const, label: 'Open' }, { value: 'resolved' as const, label: 'Resolved' }, { value: 'all' as const, label: 'All' }, ...(archived.length ? [{ value: 'archived' as const, label: `Archived (${archived.length})` }] : [])]}
        />
        <div className="field" style={{ minWidth: 'min(320px, 100%)' }}>
          <label htmlFor="nb-search" className="sr-only">Search mistakes</label>
          <input id="nb-search" className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search mistakes" />
        </div>
      </div>

      {filter === 'archived' && list.length > 0 && (
        <p className="notice xs">These mistakes are on constructions that are no longer in the active database (for example phrasal verbs whose particle is an adverb, not a preposition). They are kept as history and do not count toward your statistics or the revision queue.</p>
      )}
      {list.length === 0 ? (
        <Empty icon={filter === 'open' ? 'check' : 'notebook'} title={filter === 'open' ? 'No open mistakes' : 'Nothing here yet'}>
          {filter === 'open' ? 'Wrong answers appear here automatically, with the sentence, your answer and the explanation.' : 'Resolved mistakes appear once you have shown improvement.'}
        </Empty>
      ) : (
        <div className="stack">
          {list.map((m) => {
            const isArchived = filter === 'archived';
            return (
              <article key={m.id} className={`panel stack${m.resolved || isArchived ? '' : ' strong'}`}>
                <div className="row between">
                  {isArchived ? (
                    <span style={{ overflowWrap: 'anywhere', minWidth: 0, fontWeight: 600 }}>{termOf(m.entryId)}</span>
                  ) : (
                    <a className="linkbtn" href={`#/explore/${m.entryId}`} style={{ overflowWrap: 'anywhere', minWidth: 0, fontWeight: 600 }}>
                      {termOf(m.entryId)}
                    </a>
                  )}
                  <span className="row tight">
                    <span className={`tag${m.misses > 1 ? ' bad' : ''}`}>{m.misses}× missed</span>
                    {isArchived ? (
                      <span className="tag">Retired entry</span>
                    ) : m.resolved ? (
                      <span className="tag solid">Resolved {m.resolvedAt ? fmtDate(m.resolvedAt) : ''}</span>
                    ) : (
                      <span className="tag">{Math.min(m.correctSince, RESOLVE_AFTER)}/{RESOLVE_AFTER} correct since{m.laterDayCorrect ? ' · later day ✓' : ''}</span>
                    )}
                  </span>
                </div>
                <p style={{ fontSize: 'var(--t-lg)' }}>{m.prompt.includes('___') ? <Sentence text={m.prompt} fill={m.expected} state="ok" /> : m.prompt}</p>
                <dl className="kv">
                  <dt>You</dt>
                  <dd className="bad-text">{m.given}</dd>
                  <dt>Correct</dt>
                  <dd className="accent-text">{m.expected}</dd>
                  <dt>When</dt>
                  <dd>first {fmtDate(m.firstMissed)} · last {fmtDate(m.lastMissed)}</dd>
                </dl>
                <p className="small muted">{m.explanation}</p>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
