import { useEffect, useMemo, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import type { Entry, Question, SessionRecord, Topic } from '../../core/types.ts';
import { buildQuestion } from '../../core/engine/questions.ts';
import { TOPICS } from '../../core/engine/kb.ts';
import { evaluate, type Evaluation } from '../../core/engine/evaluate.ts';
import { MODES } from '../../core/engine/modes.ts';
import { useApp } from '../app.tsx';
import { navigate } from '../router.ts';
import { Icon } from '../icons.tsx';
import { Confirm, DIFFICULTY_LABEL, Empty, entryLabel, Meter, pct, Sentence, Stat, TOPIC_LABEL } from '../components.tsx';

/**
 * The topic tag on a question before it is answered. The three kinds of multi-word verb share
 * one label: "Phrasal-prepositional verb" would tell the learner that the blank sits in a
 * particle + preposition frame, which is a hint.
 */
const QUESTION_TOPIC_LABEL: Record<string, string> = {
  'phrasal-verb': 'Phrasal verbs',
  'prepositional-verb': 'Phrasal verbs',
  'phrasal-prepositional-verb': 'Phrasal verbs',
};

type Phase = 'study' | 'answer' | 'feedback';

export function SessionScreen({ id }: { id: string }) {
  const app = useApp();
  const initial = app.sessions.find((s) => s.id === id);
  const [session, setSession] = useState<SessionRecord | undefined>(initial);
  const questions = useMemo(() => (session ? session.questionIds.map((qid) => buildQuestion(app.index, qid, session.seed)) : []), [session?.id, app.index]);

  if (!session) {
    return (
      <div className="page page-narrow">
        <Empty icon="alert" title="Session not found" action={<a className="btn" href="#/">Back to dashboard</a>}>
          It may have been removed by an import or reset.
        </Empty>
      </div>
    );
  }
  return <Runner key={session.id} session={session} setSession={setSession} questions={questions} />;
}

function firstOpen(s: SessionRecord, qs: (Question | null)[]): number {
  for (let i = 0; i < s.results.length; i++) if (!s.results[i] && qs[i]) return i;
  return -1;
}

function Runner({ session, setSession, questions }: { session: SessionRecord; setSession: Dispatch<SetStateAction<SessionRecord | undefined>>; questions: (Question | null)[] }) {
  const app = useApp();
  const def = MODES[session.mode];
  const [idx, setIdx] = useState(() => firstOpen(session, questions));
  const [phase, setPhase] = useState<Phase>(session.mode === 'learn' ? 'study' : 'answer');
  const [text, setText] = useState('');
  const [ev, setEv] = useState<Evaluation | null>(null);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [report, setReport] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ended, setEnded] = useState(session.finishedAt !== null);
  const started = useRef(Date.now());
  const inputRef = useRef<HTMLInputElement>(null);
  const q = idx >= 0 ? questions[idx] ?? null : null;
  const entry = q ? app.index.byId.get(q.entryId) : undefined;
  const endFeedback = session.feedback === 'end';
  const missing = questions.filter((x) => !x).length;

  // Exam timer.
  const deadline = session.minutes ? session.startedAt + session.minutes * 60_000 : null;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!deadline || ended) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline, ended]);
  const remaining = deadline ? Math.max(0, deadline - now) : null;
  useEffect(() => {
    if (remaining === 0 && !ended) void finish();
  }, [remaining, ended]);

  const done = idx < 0 || ended;

  async function finish() {
    try {
      const s = await app.store.finishSession(session.id);
      // Functional update: this can run right after the last answer, before a re-render.
      if (s) setSession((prev) => (prev ? { ...prev, finishedAt: s.finishedAt } : prev));
    } catch (e) {
      app.toast(`Could not close the session: ${String(e)}`, true);
    }
    setEnded(true);
    if (session.mode === 'diagnostic' && !app.settings.diagnosticDone) {
      const fresh = await app.store.snapshot();
      const rs = fresh.responses.filter((r) => r.sessionId === session.id && !r.ungraded);
      const baseline: Partial<Record<Topic, number>> = {};
      for (const t of TOPICS) {
        const list = rs.filter((r) => r.topic === t);
        if (list.length) baseline[t] = list.filter((r) => r.correct).length / list.length;
      }
      await app.saveSettings({ diagnosticDone: true, onboarded: true, topicBaseline: baseline });
    }
    await app.refresh();
  }

  function resetForNext(next: number) {
    setIdx(next);
    setText('');
    setEv(null);
    setMore(false);
    setPhase(session.mode === 'learn' ? 'study' : 'answer');
    started.current = Date.now();
    if (next < 0) void finish();
  }

  function advance(s: SessionRecord = session) {
    resetForNext(firstOpen(s, questions));
  }

  async function submit(evaluation: Evaluation, grade?: number) {
    if (!q || busy) return;
    setBusy(true);
    try {
      const res = await app.store.recordAnswer({ sessionId: session.id, index: idx, question: q, evaluation, grade, ms: Date.now() - started.current, now: Date.now() });
      const next = res.session ?? session;
      setSession(next);
      setEv(evaluation);
      if (endFeedback) advance(next);
      else setPhase('feedback');
    } catch (e) {
      app.toast(`Your answer was NOT saved (${e instanceof Error ? e.message : String(e)}). Try again.`, true);
    } finally {
      setBusy(false);
    }
  }

  const submitTyped = (e?: FormEvent) => {
    e?.preventDefault();
    if (q && text.trim()) void submit(evaluate(q, { text }));
  };

  // Keyboard: Enter checks the typed answer (the form) and moves on from the study card and the feedback.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done || !q || report || confirmEnd) return;
      if (phase === 'study' && e.key === 'Enter') {
        e.preventDefault();
        setPhase('answer');
        return;
      }
      if (phase === 'feedback' && (e.key === 'Enter' || e.key === 'ArrowRight')) {
        e.preventDefault();
        advance();
        return;
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (phase === 'answer' && q) inputRef.current?.focus();
  }, [phase, idx]);

  if (done) return <Results session={session} questions={questions} />;
  if (!q || !entry) return null;

  const total = questions.length;
  const answeredCount = session.results.filter(Boolean).length;
  // While feedback shows, the current question is already counted as answered.
  const position = phase === 'feedback' ? answeredCount : answeredCount + 1;
  const fillState = ev?.verdict === 'correct' ? 'ok' : ev ? 'bad' : undefined;

  return (
    <div className="quiz">
      <div className="quiz-top">
        <div className="quiz-meta">
          <div className="row">
            <button className="btn ghost sm" onClick={() => navigate('/')} aria-label="Leave session (progress is saved)">
              <Icon name="left" size={16} /> Leave
            </button>
            <span className="eyebrow">{(session.config?.label as string) ?? def.title}</span>
          </div>
          <div className="row">
            {remaining !== null && (
              <span className={`timer${remaining < 60_000 ? ' low' : ''}`} role="timer" aria-label="Time remaining">
                {String(Math.floor(remaining / 60_000)).padStart(2, '0')}:{String(Math.floor((remaining % 60_000) / 1000)).padStart(2, '0')}
              </span>
            )}
            <span className="quiz-count" aria-live="polite">
              <b>{Math.min(position, total)}</b> / {total}
            </span>
          </div>
        </div>
        <div className="segments" aria-hidden="true">
          {session.results.map((r, i) => (
            <i key={i} className={i === idx ? 'now' : !r ? '' : endFeedback ? 'skip' : r.verdict === 'correct' ? 'done' : r.verdict === 'incorrect' ? 'bad' : 'skip'} />
          ))}
        </div>
        {missing > 0 && <p className="notice xs">{missing} question(s) in this session refer to entries that no longer exist after a database update and were skipped.</p>}
      </div>

      {phase === 'study' ? (
        <StudyCard entry={entry} onDone={() => setPhase('answer')} />
      ) : (
        <>
          <section className="q-card" aria-labelledby="q-prompt">
            <div className="row between">
              <span className="q-instruction">{q.instruction}</span>
              <span className="row tight">
                <span className="tag">{QUESTION_TOPIC_LABEL[q.topic] ?? TOPIC_LABEL[q.topic]}</span>
                <span className="tag">{DIFFICULTY_LABEL[q.difficulty]}</span>
              </span>
            </div>
            {q.context && <p className="q-context">{q.context}</p>}
            <p id="q-prompt" className="q-prompt">
              <Sentence text={q.prompt} fill={ev && !endFeedback ? ev.given : undefined} state={fillState} />
            </p>

            <form className="typed" onSubmit={submitTyped}>
                <label htmlFor="answer" className="sr-only">Your answer</label>
                <input
                  id="answer"
                  ref={inputRef}
                  className={`input${phase === 'feedback' ? (ev?.verdict === 'correct' ? ' ok' : ev?.verdict === 'incorrect' ? ' bad' : '') : ''}`}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  disabled={phase === 'feedback' || busy}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="Type the missing word"
                aria-describedby="q-prompt"
                />
                {phase === 'answer' && (
                  <button className="btn primary lg" type="submit" disabled={!text.trim() || busy}>
                    Check
                  </button>
                )}
              </form>
          </section>

          {phase === 'answer' && (
            <div className="quiz-actions">
              <span className="hint">
                <span className="kbd">Enter</span> check
              </span>
            </div>
          )}

          {phase === 'feedback' && ev && (
            <section className={`feedback ${ev.verdict === 'correct' ? 'ok' : ev.verdict === 'incorrect' ? 'bad' : 'neutral'}`} aria-live="polite">
              <div className="row between">
                <span className="feedback-verdict">
                  <Icon name={ev.verdict === 'correct' ? 'check' : ev.verdict === 'incorrect' ? 'x' : 'info'} size={24} />
                  {ev.verdict === 'correct' ? 'Correct' : ev.verdict === 'incorrect' ? 'Not quite' : 'Not scored'}
                </span>
                <button className="btn primary" onClick={() => advance()} autoFocus>
                  Next <span className="kbd" style={{ borderColor: 'var(--accent-ink)', color: 'var(--accent-ink)' }}>Enter</span>
                </button>
              </div>
              <p className="feedback-answer">
                Answer: <b>{q.correctDisplay}</b>
                {ev.verdict === 'incorrect' && ev.given && <span className="muted"> · you answered “{ev.given}”</span>}
              </p>
              {q.accepted.length > 1 && !q.correctDisplay.startsWith('no word') && <p className="small muted">Also accepted here: {q.accepted.filter((a) => a !== q.correctDisplay).join(', ')}</p>}
              {ev.note && <p>{ev.note}</p>}
              <p className="muted">{q.explanation}</p>
              <div className="row">
                <button className="linkbtn small" onClick={() => setMore((m) => !m)} aria-expanded={more}>
                  {more ? 'Less' : 'More detail'}
                </button>
                <a className="linkbtn small" href={`#/explore/${entry.id}`}>Open “{entryLabel(entry)}” in Explorer</a>
                <button className="linkbtn small" style={{ color: 'var(--ink-3)' }} onClick={() => setReport(true)}>
                  Report a problem
                </button>
              </div>
              {more && <MoreDetail q={q} entry={entry} />}
            </section>
          )}
        </>
      )}

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn ghost sm" onClick={() => setConfirmEnd(true)}>
          End session now
        </button>
      </div>

      {confirmEnd && (
        <Confirm title="End this session?" confirmLabel="End session" onCancel={() => setConfirmEnd(false)} onConfirm={() => { setConfirmEnd(false); void finish(); }}>
          <p>Answers given so far are already saved and count. Unanswered questions are simply left out — they are not marked wrong.</p>
        </Confirm>
      )}
      {report && (
        <Confirm
          title="Report this question?"
          confirmLabel="Report and void"
          onCancel={() => setReport(false)}
          onConfirm={async () => {
            setReport(false);
            try {
              await app.store.flagQuestion(q.id);
              await app.store.voidResponse(`${session.id}:${idx}`, (qid) => buildQuestion(app.index, qid, session.seed));
              const fresh = await app.store.snapshot();
              const s = fresh.sessions.find((x) => x.id === session.id);
              if (s) setSession(s);
              setEv((e) => (e ? { ...e, verdict: 'ungraded', note: 'Reported. This answer no longer counts, and the question will not be shown again.' } : e));
              await app.refresh();
            } catch (e) {
              app.toast(`Report failed: ${String(e)}`, true);
            }
          }}
        >
          <p>Use this if another answer is also correct, the sentence is unnatural, or the answer is wrong. Your answer will be removed from scoring and scheduling, and this question will be hidden from future sessions (you can restore it in Settings).</p>
        </Confirm>
      )}
    </div>
  );
}

function MoreDetail({ q, entry }: { q: Question; entry: Entry }) {
  return (
    <div className="more">
      <dl className="kv">
        <dt>Construction</dt>
        <dd>{entry.term} <span className="faint mono xs">{entry.workbookId}</span></dd>
        <dt>Category</dt>
        <dd>{entry.categoryLabel}</dd>
        {q.rule && (
          <>
            <dt>Grammar</dt>
            <dd>{q.rule}</dd>
          </>
        )}
        <dt>Meaning</dt>
        <dd>{entry.meaning}</dd>
        {entry.examples.length > 0 && (
          <>
            <dt>Examples</dt>
            <dd>{entry.examples.join(' · ')}</dd>
          </>
        )}
        {q.memory && (
          <>
            <dt>Remember</dt>
            <dd>{q.memory}</dd>
          </>
        )}
        {entry.commonErrors.length > 0 && (
          <>
            <dt>Avoid</dt>
            <dd>{entry.commonErrors.join(' · ')}</dd>
          </>
        )}
        {entry.verification === 'usage-varies' && (
          <>
            <dt>Note</dt>
            <dd className="warn-text">Usage varies for this pattern — read the notes in the Explorer before treating it as a fixed rule.</dd>
          </>
        )}
      </dl>
    </div>
  );
}

function StudyCard({ entry, onDone }: { entry: Entry; onDone: () => void }) {
  return (
    <section className="study" aria-label={`Study: ${entry.term}`}>
      <div className="row between">
        <span className="q-instruction">New construction</span>
        <span className="row tight">
          <span className="tag accent">{entry.categoryLabel}</span>
          <span className="tag">{DIFFICULTY_LABEL[entry.difficulty]}</span>
        </span>
      </div>
      <h2 className="study-term">{entry.term}</h2>
      <p className="lead" style={{ color: 'var(--ink)' }}>{entry.meaning}</p>
      {entry.structure && <p className="mono small muted">{entry.structure}</p>}
      <ul className="examples">
        {entry.examples.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      {(entry.distinction || entry.notes) && <p className="muted">{[entry.distinction, entry.notes].filter(Boolean).join(' ')}</p>}
      {entry.commonErrors.length > 0 && (
        <p className="small">
          <span className="bad-text mono xs">AVOID </span>
          {entry.commonErrors.join(' · ')}
        </p>
      )}
      {entry.verification === 'usage-varies' && <p className="notice xs">Usage varies: authorities differ on this distinction. Treat it as a tendency, not a fixed rule.</p>}
      <div className="row between">
        <span className="hint">
          <span className="kbd">Enter</span> when ready
        </span>
        <button className="btn primary lg" onClick={onDone} autoFocus>
          Check yourself <Icon name="right" size={18} />
        </button>
      </div>
    </section>
  );
}

function Results({ session, questions }: { session: SessionRecord; questions: (Question | null)[] }) {
  const app = useApp();
  const rs = session.results;
  const answered = rs.filter(Boolean).length;
  const graded = rs.filter((r) => r && r.verdict !== 'ungraded');
  const correct = graded.filter((r) => r!.verdict === 'correct').length;
  const wrong = graded.length - correct;
  const marks = Number(session.config?.marks ?? 1);
  const negative = Number(session.config?.negative ?? 0);
  const isExam = session.mode === 'exam';
  const score = correct * marks - wrong * negative;
  const responses = app.allResponses.filter((r) => r.sessionId === session.id);
  const seconds = Math.round(responses.reduce((s, r) => s + r.ms, 0) / 1000);
  const byTopic = new Map<string, { n: number; c: number }>();
  rs.forEach((r, i) => {
    const q = questions[i];
    if (!r || !q || r.verdict === 'ungraded') return;
    const t = byTopic.get(q.topic) ?? { n: 0, c: 0 };
    t.n++;
    if (r.verdict === 'correct') t.c++;
    byTopic.set(q.topic, t);
  });
  const [open, setOpen] = useState<number | null>(null);

  return (
    <div className="page page-narrow">
      <header className="stack">
        <span className="eyebrow accent">{(session.config?.label as string) ?? MODES[session.mode].title} · complete</span>
        <div className="row" style={{ alignItems: 'flex-end', gap: 'var(--s6)' }}>
          <span className="result-score num">
            {isExam ? score.toFixed(marks % 1 || negative % 1 ? 1 : 0) : correct}
            <small> / {isExam ? (questions.length * marks).toFixed(marks % 1 ? 1 : 0) : graded.length}</small>
          </span>
          <div className="stack sm">
            <p className="lead">
              {graded.length === 0
                  ? 'No scored answers in this session.'
                  : correct / graded.length >= 0.9
                    ? 'Excellent — these are now scheduled further apart.'
                    : correct / graded.length >= 0.6
                      ? 'Solid. Missed items come back sooner, so they will stick.'
                      : 'Tough set. Every miss is in your Mistake Notebook and returns in a few minutes.'}
            </p>
          </div>
        </div>
      </header>

      <div className="statbar">
        <Stat label="Accuracy" value={pct(graded.length ? correct / graded.length : null)} />
        <Stat label="Answered" value={answered} sub={`/ ${questions.length}`} />
        <Stat label="Time" value={seconds >= 60 ? `${Math.floor(seconds / 60)}m` : `${seconds}s`} note={seconds >= 60 ? `${seconds % 60}s` : undefined} />
        <Stat label={isExam ? 'Unanswered' : 'To revisit'} value={isExam ? questions.length - answered : wrong} />
      </div>

      {isExam && (
        <p className="small muted">
          Marking: {marks} per correct answer{negative ? `, −${negative} per wrong answer` : ''}, 0 for unanswered. This is a custom-generated test in the ICSE format, not an official CISCE paper.
        </p>
      )}

      {byTopic.size > 1 && (
        <div className="panel">
          <div className="panel-head"><h2>By topic</h2></div>
          <div className="stack">
            {[...byTopic.entries()].map(([t, v]) => (
              <div key={t} className="hbar">
                <span>{TOPIC_LABEL[t]}</span>
                <Meter value={v.c} max={v.n} label={`${TOPIC_LABEL[t]} accuracy`} />
                <span className="num small">{v.c}/{v.n}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <section className="stack">
        <span className="section-label">Question review</span>
        <div className="list">
          {questions.map((q, i) => {
            const r = rs[i];
            if (!q) return null;
            const entry = app.index.byId.get(q.entryId);
            return (
              <div key={i}>
                <button className="list-item" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
                  <Icon name={!r ? 'minus' : r.verdict === 'correct' ? 'check' : r.verdict === 'incorrect' ? 'x' : 'info'} style={{ color: !r ? 'var(--ink-3)' : r.verdict === 'correct' ? 'var(--ok)' : r.verdict === 'incorrect' ? 'var(--bad)' : 'var(--warn)', flex: 'none' }} />
                  <span className="grow">
                    <span className="truncate" style={{ display: 'block' }}>
                      {q.prompt.replace('___', `[${q.correctDisplay}]`)}
                    </span>
                    <span className="xs faint mono">
                      {q.categoryLabel} · {!r ? 'not answered' : r.verdict === 'ungraded' ? 'not scored' : `you: ${r.given || '—'}`}
                    </span>
                  </span>
                  <span className="tag">{entry ? entryLabel(entry) : ''}</span>
                </button>
                {open === i && (
                  <div className="panel flat stack small" style={{ borderWidth: 0 }}>
                    <p>
                      Answer: <b className="accent-text">{q.correctDisplay}</b>
                    </p>
                    <p className="muted">{q.explanation}</p>
                    {entry && <a className="linkbtn" href={`#/explore/${entry.id}`}>Open in Explorer</a>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <div className="row">
        <a className="btn primary lg" href="#/">
          Dashboard <Icon name="right" size={18} />
        </a>
        {wrong > 0 && (
          <button className="btn" onClick={() => app.start('notebook')}>
            Re-attempt mistakes
          </button>
        )}
        <button className="btn ghost" onClick={() => app.start(session.mode === 'diagnostic' ? 'learn' : session.mode === 'exam' ? 'standard' : session.mode)}>
          {session.mode === 'diagnostic' ? 'Start learning' : 'Another round'}
        </button>
      </div>
    </div>
  );
}
