import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CategoryId, Difficulty, ExamRelevance, MasteryState, Topic } from '../../core/types.ts';
import { TOPICS } from '../../core/engine/kb.ts';
import { CATEGORY_LABEL } from '../../core/import/psf.ts';
import { MIN_QUESTIONS, NO_PREP } from '../../core/engine/questions.ts';
import { masteryState, MASTERY_LABEL, MASTERY_ORDER } from '../../core/engine/mastery.ts';
import { useApp } from '../app.tsx';
import { Icon } from '../icons.tsx';
import { Chips, DIFFICULTY_LABEL, Empty, entryLabel, Field, fmtDate, MasteryTag, PageHead, RELEVANCE_LABEL, Sentence, TOPIC_LABEL } from '../components.tsx';

const PAGE = 60;

export function Explorer() {
  const app = useApp();
  const [q, setQ] = useState('');
  const [topics, setTopics] = useState<Topic[]>([]);
  const [category, setCategory] = useState<CategoryId | ''>('');
  const [difficulty, setDifficulty] = useState<Difficulty[]>([]);
  const [relevance, setRelevance] = useState<ExamRelevance | ''>('');
  const [mastery, setMastery] = useState<MasteryState[]>([]);
  const [pattern, setPattern] = useState('');
  const [tested, setTested] = useState<('open' | 'done')[]>([]);
  const [shown, setShown] = useState(PAGE);
  const search = useDeferredValue(q.trim().toLowerCase());
  const pat = useDeferredValue(pattern.trim().toLowerCase());
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && (e.target as HTMLElement).tagName !== 'INPUT') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const results = useMemo(() => {
    const words = search.split(/\s+/).filter(Boolean);
    return app.index.allEntries.filter((e) => {
      if (topics.length && !e.topics.some((t) => topics.includes(t))) return false;
      if (category && e.category !== category) return false;
      if (difficulty.length && !difficulty.includes(e.difficulty)) return false;
      if (relevance && e.examRelevance !== relevance) return false;
      if (pat && !`${e.structure} ${e.term}`.toLowerCase().includes(pat)) return false;
      if (tested.length === 1 && ((app.records.get(e.id)?.questionsSeen?.length ?? 0) >= MIN_QUESTIONS) !== (tested[0] === 'done')) return false;
      if (mastery.length && !mastery.includes(masteryState(app.records.get(e.id), app.policy, app.unresolved.has(e.id)))) return false;
      if (words.length) {
        const hay = `${e.term} ${e.headword} ${e.meaning} ${e.examples.join(' ')} ${e.id} ${e.workbookId} ${e.particles.map((w) => `|${w}|`).join(' ')}`.toLowerCase();
        if (!words.every((w) => hay.includes(w))) return false;
      }
      return true;
    });
  }, [search, topics, category, difficulty, relevance, mastery, tested, pat, app.index, app.records]);

  useEffect(() => setShown(PAGE), [search, topics, category, difficulty, relevance, mastery, tested, pat]);
  const active = !!(search || topics.length || category || difficulty.length || relevance || mastery.length || tested.length || pat);

  return (
    <div className="page">
      <PageHead eyebrow="PCPV Explorer" title="The database" lead={`${app.index.entries.length.toLocaleString()} applications from PCPV_DATABASE: every construction, meaning, example, usage note and common error, with its test sentences and your review status.`} />

      <section className="stack">
        <div className="field">
          <label htmlFor="search">Search terms, meanings and examples <span className="kbd">/</span></label>
          <input id="search" ref={searchRef} className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. insist, look after, |of|, PCPV-A0002" style={{ fontSize: 'var(--t-lg)' }} />
        </div>
        <div className="grid grid-3">
          <Field label="Category">
            {(id) => (
              <select id={id} className="select" value={category} onChange={(e) => setCategory(e.target.value as CategoryId | '')}>
                <option value="">All categories</option>
                {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Exam relevance">
            {(id) => (
              <select id={id} className="select" value={relevance} onChange={(e) => setRelevance(e.target.value as ExamRelevance | '')}>
                <option value="">Any</option>
                {Object.entries(RELEVANCE_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Pattern contains">{(id) => <input id={id} className="input" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="-ing, separable, + of" />}</Field>
        </div>
        <div className="grid grid-3">
          <div className="field">
            <span className="label">Topic</span>
            <Chips label="Topic" values={topics} onChange={setTopics} options={TOPICS.map((t) => ({ value: t, label: TOPIC_LABEL[t]! }))} />
          </div>
          <div className="field">
            <span className="label">Difficulty</span>
            <Chips label="Difficulty" values={difficulty} onChange={setDifficulty} options={([1, 2, 3] as Difficulty[]).map((d) => ({ value: d, label: DIFFICULTY_LABEL[d]! }))} />
          </div>
          <div className="field">
            <span className="label">Mastery</span>
            <Chips label="Mastery" values={mastery} onChange={setMastery} options={MASTERY_ORDER.map((m) => ({ value: m, label: MASTERY_LABEL[m] }))} />
          </div>
          <div className="field">
            <span className="label">Tested on two sentences</span>
            <Chips label="Tested on two sentences" values={tested} onChange={setTested} options={[{ value: 'open' as const, label: 'Not yet' }, { value: 'done' as const, label: 'Done' }]} />
          </div>
        </div>
        <div className="row between">
          <span className="small muted" aria-live="polite">
            <b className="num">{results.length}</b> {results.length === 1 ? 'entry' : 'entries'}
          </span>
          <div className="row">
            {active && (
              <button className="btn ghost sm" onClick={() => { setQ(''); setTopics([]); setCategory(''); setDifficulty([]); setRelevance(''); setMastery([]); setTested([]); setPattern(''); }}>
                Clear filters
              </button>
            )}
            {active && results.length > 0 && (
              <button className="btn sm" onClick={() => app.start('topic', { entryIds: results.slice(0, 200).map((e) => e.id), length: Math.min(12, results.length), label: 'Explorer selection' })}>
                Practise these
              </button>
            )}
          </div>
        </div>
      </section>

      {results.length === 0 ? (
        <Empty icon="explore" title="No entries match">Try fewer filters or a shorter search word.</Empty>
      ) : (
        <div className="list">
          {results.slice(0, shown).map((e) => (
            <a key={e.id} className="list-item" href={`#/explore/${e.id}`}>
              <span className="mono xs faint" style={{ width: 56, flex: 'none' }}>{e.id}</span>
              <span className="grow">
                <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{e.term}</span>
                <span className="truncate small muted" style={{ display: 'block' }}>{e.meaning}</span>
              </span>
              <span className="tag hide-sm">{e.categoryLabel.replace(/ · .*/, '')}</span>
              <span className="tag hide-sm num" title="Sentences answered correctly / sentences in the bank">{app.records.get(e.id)?.questionsCorrect?.length ?? 0}/{app.index.questionsByEntry.get(e.id)?.length ?? 0}</span>
              <MasteryTag state={masteryState(app.records.get(e.id), app.policy, app.unresolved.has(e.id))} />
            </a>
          ))}
        </div>
      )}
      {shown < results.length && (
        <button className="btn ghost block" onClick={() => setShown((s) => s + PAGE)}>
          Show more ({results.length - shown} remaining)
        </button>
      )}
    </div>
  );
}

export function EntryDetail({ id }: { id: string }) {
  const app = useApp();
  const e = app.index.byId.get(id);
  if (!e) return <div className="page page-narrow"><Empty icon="alert" title="Entry not found" action={<a className="btn" href="#/explore">Back to Explorer</a>}>No entry has the ID {id}.</Empty></div>;
  const r = app.records.get(e.id);
  const state = masteryState(r, app.policy, app.unresolved.has(e.id));
  const mistakes = app.mistakes.filter((m) => m.entryId === e.id);
  const bank = app.index.questionsByEntry.get(e.id) ?? [];
  const seen = new Set(r?.questionsSeen ?? []);
  const right = new Set(r?.questionsCorrect ?? []);
  const row = (label: string, value: ReactNode) =>
    value ? (
      <>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </>
    ) : null;

  return (
    <div className="page page-narrow">
      <a className="linkbtn small" href="#/explore"><Icon name="left" size={14} /> Explorer</a>
      <header className="stack">
        <div className="row tight">
          <span className="tag accent">{e.categoryLabel}</span>
          {e.topics.map((t) => <span key={t} className="tag">{TOPIC_LABEL[t]}</span>)}
          <span className="tag">{DIFFICULTY_LABEL[e.difficulty]}</span>
          <span className={`tag${e.examRelevance === 'icse-exam-pattern' ? ' violet' : ''}`}>{RELEVANCE_LABEL[e.examRelevance]}</span>
          {e.verification === 'usage-varies' && <span className="tag warn">Usage varies</span>}
          {e.verification === 'unverified' && <span className="tag">Not dictionary-checked</span>}
          <span className="tag mono">{e.workbookId}</span>
        </div>
        <h1 className="display" style={{ overflowWrap: 'anywhere' }}>{e.term}</h1>
        <p className="lead" style={{ color: 'var(--ink)' }}>{e.meaning}</p>
        <div className="row">
          <button className="btn primary" disabled={!bank.length} onClick={() => app.start('topic', { entryIds: [e.id, ...e.related.filter((x) => app.index.byId.has(x))], length: Math.min(6, 1 + e.related.length), label: `Practise: ${entryLabel(e)}` })}>
            <Icon name="play" size={16} /> Practise this {e.related.length ? '+ related' : ''}
          </button>
          <MasteryTag state={state} />
        </div>
      </header>

      <section className="panel stack">
        <span className="section-label">Usage</span>
        <ul className="examples">{e.examples.map((x) => <li key={x}>{x}</li>)}</ul>
        <dl className="kv">
          {row('Grammar', <span className="mono small">{e.structure}</span>)}
          {row('Register', e.register)}
          {row('Alternatives', e.alternatives)}
          {row('Distinction', e.distinction)}
          {row('Notes', e.notes)}
          {row('Common errors', e.commonErrors.length ? <span className="bad-text">{e.commonErrors.join(' · ')}</span> : null)}
          {row('Prepositional word', <span className="mono small">{e.mainWord}{e.secondaryWords ? ` · ${e.secondaryWords}` : ''}</span>)}
          {row('Word function', e.wordFunction)}
          {row('Preceded by', e.precededBy)}
          {row('Followed by', e.followedBy)}
          {row('ICSE question type', e.questionType)}
          {row('Exam priority', e.examPriority)}
          {row('Tags', e.tags.length ? e.tags.join(' · ') : null)}
        </dl>
        {e.verification === 'unverified' && <p className="notice xs">Workbook status: {e.verificationNote}.</p>}
        {e.verification === 'usage-varies' && <p className="notice xs">The source marks this pattern “usage varies”: the stated distinction is a tendency, regional, or disputed between authorities. Spot-check it in a current learner’s dictionary before teaching it as a rule.</p>}
      </section>

      {e.related.length > 0 && (
        <section className="stack">
          <span className="section-label">Related constructions</span>
          <div className="list">
            {e.related.map((rid) => {
              const o = app.index.byId.get(rid);
              return o ? (
                <a key={rid} className="list-item" href={`#/explore/${rid}`}>
                  <span className="mono xs faint" style={{ width: 56 }}>{rid}</span>
                  <span className="grow truncate">{o.term}</span>
                  <span className="small muted truncate" style={{ maxWidth: '45%' }}>{o.meaning}</span>
                </a>
              ) : null;
            })}
          </div>
        </section>
      )}

      <section className="panel stack">
        <span className="section-label">Test sentences · {bank.length} in the bank · {right.size} answered correctly</span>
        {bank.length < MIN_QUESTIONS && <p className="notice xs">This application has fewer than {MIN_QUESTIONS} verified questions, so it is not counted as covered.</p>}
        <div className="list">
          {bank.map((b) => (
            <div key={b.id} className="list-item">
              <span className="grow">
                <span style={{ display: 'block' }}><Sentence text={b.sentence} fill={right.has(b.id) ? (b.answer === NO_PREP ? '—' : b.answer) : undefined} state={right.has(b.id) ? 'ok' : undefined} /></span>
                <span className="xs faint mono">{b.origin === 'authored' ? 'written for this construction' : b.origin === 'database-test-item' ? 'database test item' : `database example ${b.origin.slice(-1)}`} · {b.id}</span>
              </span>
              <span className={`tag${right.has(b.id) ? ' accent' : ''}`}>{right.has(b.id) ? 'Correct' : seen.has(b.id) ? 'Attempted' : 'Not asked yet'}</span>
            </div>
          ))}
        </div>
        <p className="small faint">Answers stay hidden here until you have typed them correctly.</p>
      </section>

      <section className="panel stack">
        <span className="section-label">Your review status</span>
        {r ? (
          <dl className="kv">
            {row('State', <MasteryTag state={state} />)}
            {row('Answers', `${r.successes} correct · ${r.failures} wrong · ${r.lapses} lapses`)}
            {row('Interval', `${r.intervalDays} day${r.intervalDays === 1 ? '' : 's'} · ease ${r.ease.toFixed(2)}`)}
            {row('Next review', r.due ? `${fmtDate(r.due)}${r.due <= Date.now() ? ' (due now)' : ''}` : '—')}
            {row('Correct on', `${r.successDays.length} separate day(s), ${right.size} different sentence(s)`)}
            {row('Sentences attempted', `${seen.size} of ${bank.length}`)}
            {row('Recent', (
              <span className="row tight" aria-label="Recent answers">
                {r.history.map((h, i) => <i key={i} className="dot" title={`${new Date(h.t).toLocaleString()} · ${h.format}`} style={{ background: h.ok ? 'var(--ok)' : 'var(--bad)' }} />)}
              </span>
            ))}
            {row('Open mistakes', mistakes.filter((m) => !m.resolved).length || null)}
          </dl>
        ) : (
          <p className="small muted">Not studied yet.</p>
        )}
      </section>

      <section className="panel flat stack small">
        <span className="section-label">Provenance</span>
        <ul style={{ margin: 0, paddingLeft: 18 }} className="muted">
          {e.source.map((s, i) => (
            <li key={i}>
              {s.file}
              {s.sheet ? ` › ${s.sheet} › row ${s.row}` : ''} ({s.originalId})
            </li>
          ))}
        </ul>
        <p className="muted">Entry origin: {e.origin}</p>
        {e.reviewFlags.length > 0 && <p className="warn-text">Review flags: {e.reviewFlags.join('; ')}</p>}
      </section>
    </div>
  );
}
