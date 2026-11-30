import { useMemo } from 'react';
import { accuracyByDay, accuracyByDifficulty, accuracyByTopic, bankCoverage, consistency, errorPatterns, graded, learnerCoverage, masteryDistribution, trend, type Rate } from '../../core/engine/analytics.ts';
import { CATEGORY_LABEL } from '../../core/import/psf.ts';
import { MIN_QUESTIONS } from '../../core/engine/questions.ts';
import type { CategoryId } from '../../core/types.ts';
import { addDays, dayKey } from '../../core/engine/srs.ts';
import { useApp } from '../app.tsx';
import { DIFFICULTY_LABEL, Empty, fmtDate, MasteryBar, Meter, PageHead, pct, Stat, TOPIC_LABEL } from '../components.tsx';

export function Analytics() {
  const app = useApp();
  const now = Date.now();
  const rs = app.responses;
  const a = useMemo(() => {
    const ids = app.eligible.map((e) => e.id);
    return {
      byDay: accuracyByDay(rs, now, 30),
      byTopic: accuracyByTopic(rs).filter((r) => r.answered > 0),
      byDiff: accuracyByDifficulty(rs),
      bank: bankCoverage(app.index),
      mine: learnerCoverage(ids, app.records, app.mistakes, app.policy),
      byCategory: (Object.keys(CATEGORY_LABEL) as CategoryId[]).map((c) => {
        const list = app.eligible.filter((e) => e.category === c);
        return { c, total: list.length, twice: list.filter((e) => (app.records.get(e.id)?.questionsSeen?.length ?? 0) >= MIN_QUESTIONS).length };
      }).filter((x) => x.total > 0),
      dist: masteryDistribution(ids, app.records, app.mistakes, app.policy),
      cons: consistency(app.days, now),
      errors: errorPatterns(rs),
      trend: trend(rs, now),
      newPerDay: Array.from({ length: 30 }, (_, i) => {
        const k = dayKey(addDays(now, i - 29));
        return { k, n: app.days.find((d) => d.day === k)?.newLearned ?? 0 };
      }),
    };
  }, [rs, app.records, app.mistakes, app.days, app.eligible]);
  const scored = graded(rs);
  const gradedCount = scored.length;
  const correctCount = scored.filter((r) => r.correct).length;
  // Answers on entries outside the active database stay stored as history but are not counted here.
  const historical = app.allResponses.length - rs.length;
  const active14 = new Set(app.days.filter((d) => d.answered > 0).map((d) => d.day));

  return (
    <div className="page">
      <PageHead eyebrow="Analytics" title="How it’s going" lead="Every number here is computed from your saved answers, your review records and the question bank itself. Unscored answers are excluded from accuracy." />
      {historical > 0 && (
        <p className="notice xs">
          {historical} earlier answer{historical === 1 ? ' is' : 's are'} on constructions outside the current database (archived when it changed). They stay in your history and session results but are not counted in these statistics. Study days and streaks still include them.
        </p>
      )}
      <section className="panel stack">
        <div className="panel-head">
          <h2>Application coverage</h2>
          <span className="xs faint mono">one application = one construction or sense in PSF_MASTER</span>
        </div>
        <div className="statbar">
          <Stat label="Database coverage" value={`${a.bank.percent.toFixed(a.bank.percent === 100 ? 0 : 1)}%`} note={`${a.bank.covered.toLocaleString()} of ${a.bank.applications.toLocaleString()} applications have 2+ verified questions`} />
          <Stat label="Tested twice" value={a.mine.testedTwice} sub={`/ ${a.mine.applications}`} note="answered on two different sentences" />
          <Stat label="Not yet tested twice" value={a.mine.notTestedTwice} note={`${a.mine.attempted} attempted at least once`} />
          <Stat label="Mastered" value={a.mine.mastered} note={`${a.mine.needRevision} need revision`} />
        </div>
        <div className="hbar">
          <span>Your coverage</span>
          <Meter value={a.mine.testedTwice} max={Math.max(1, a.mine.applications)} label="Applications tested on two sentences" />
          <span className="num small">{a.mine.percent.toFixed(1)}%</span>
        </div>
        <p className="small muted">
          {a.mine.questionsAnswered.toLocaleString()} of {a.bank.questions.toLocaleString()} bank questions answered, {a.mine.questionsCorrect.toLocaleString()} correctly. Each application’s own count is on its Explorer page; the Explorer can list those not yet tested twice.
        </p>
        {a.bank.incomplete.length > 0 && (
          <div className="stack sm">
            <p className="notice xs">{a.bank.incomplete.length} application(s) have fewer than two verified questions and are not counted as covered:</p>
            <div className="list">
              {a.bank.incomplete.slice(0, 40).map((x) => (
                <a key={x.id} className="list-item" href={`#/explore/${x.id}`}>
                  <span className="mono xs faint" style={{ width: 64, flex: 'none' }}>{x.id}</span>
                  <span className="grow truncate">{x.term}</span>
                  <span className="tag warn">{x.questions} question{x.questions === 1 ? '' : 's'}</span>
                </a>
              ))}
            </div>
            {a.bank.incomplete.length > 40 && <p className="small faint">…and {a.bank.incomplete.length - 40} more (full list in data/IMPORT_REPORT.md).</p>}
          </div>
        )}
        <div className="stack">
          {a.byCategory.map((x) => (
            <div key={x.c} className="hbar">
              <span className="truncate">{CATEGORY_LABEL[x.c]}</span>
              <Meter value={x.twice} max={Math.max(1, x.total)} label={`${CATEGORY_LABEL[x.c]}: applications tested twice`} />
              <span className="num small">{x.twice}/{x.total}</span>
            </div>
          ))}
        </div>
      </section>
      {gradedCount === 0 ? (
        <Empty icon="analytics" title="No answers yet" action={<button className="btn primary" onClick={() => app.start('standard')}>Start a standard quiz</button>}>
          Charts appear once you have answered some questions.
        </Empty>
      ) : (
        <>
          <div className="statbar">
            <Stat label="Questions attempted" value={gradedCount} note={`${correctCount} correct · ${gradedCount - correctCount} incorrect`} />
            <Stat label="Accuracy" value={pct(gradedCount ? correctCount / gradedCount : null)} note="all scored answers" />
            <Stat label="Last 7 days" value={pct(a.trend.recent.accuracy)} note={a.trend.delta === null ? 'needs 10+ answers in each week to compare' : `${a.trend.delta >= 0 ? '+' : ''}${Math.round(a.trend.delta * 100)} pts vs previous week`} />
            <Stat label="Consistency" value={pct(a.cons)} note="days studied in the last 14" />
          </div>

          <section className="panel">
            <div className="panel-head">
              <h2>Accuracy over 30 days</h2>
              <span className="xs faint mono">bar height = accuracy · label = answers</span>
            </div>
            <DayBars data={a.byDay} />
          </section>

          <div className="grid grid-2">
            <section className="panel stack">
              <div className="panel-head"><h2>By topic</h2></div>
              {a.byTopic.map((r) => <RateRow key={r.key} label={TOPIC_LABEL[r.key] ?? r.key} r={r} />)}
            </section>
            <section className="panel stack">
              <div className="panel-head"><h2>By difficulty</h2></div>
              {a.byDiff.map((r) => <RateRow key={r.key} label={DIFFICULTY_LABEL[Number(r.key)]!} r={r} />)}
            </section>
          </div>

          <section className="panel">
            <div className="panel-head"><h2>Mastery distribution</h2></div>
            <MasteryBar dist={a.dist} />
          </section>

          <div className="grid grid-2">
            <section className="panel stack">
              <div className="panel-head"><h2>Pace</h2></div>
              <Stat label="Forecast finish" value={app.plan.forecastFinish ? fmtDate(app.plan.forecastFinish) : '—'} note={app.plan.forecastFinish ? 'all items introduced, at current pace' : 'needs recent activity'} />
            </section>
            <section className="panel stack">
              <div className="panel-head"><h2>Common error patterns</h2></div>
              {a.errors.length === 0 ? (
                <p className="small faint">No repeated preposition swaps yet.</p>
              ) : (
                <div className="list">
                  {a.errors.map((e) => (
                    <div key={`${e.given}-${e.expected}`} className="list-item">
                      <span className="grow">
                        wrote <b className="bad-text">{e.given}</b> where <b className="accent-text">{e.expected}</b> was needed
                      </span>
                      <span className="num">{e.count}×</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="grid grid-2">
            <section className="panel stack">
              <div className="panel-head"><h2>Review consistency</h2><span className="xs faint mono">last 14 days</span></div>
              <div className="calendar" role="img" aria-label={`Studied on ${Math.round(a.cons * 14)} of the last 14 days`}>
                {Array.from({ length: 14 }, (_, i) => {
                  const k = dayKey(addDays(now, i - 13));
                  return <i key={k} className={`${active14.has(k) ? 'on' : ''}${i === 13 ? ' today' : ''}`} title={k} />;
                })}
              </div>
            </section>
            <section className="panel stack">
              <div className="panel-head"><h2>New items per day</h2><span className="xs faint mono">30 days</span></div>
              <MiniBars values={a.newPerDay.map((d) => d.n)} label="New items per day" />
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function RateRow({ label, r }: { label: string; r: Rate }) {
  return (
    <div className="hbar">
      <span className="truncate">{label}</span>
      <Meter value={r.correct} max={Math.max(1, r.answered)} label={`${label} accuracy`} />
      <span className="num small">{r.answered ? `${pct(r.accuracy)}` : '—'} <span className="faint">({r.answered})</span></span>
    </div>
  );
}

function DayBars({ data }: { data: Rate[] }) {
  const W = 600;
  const H = 150;
  const bw = W / data.length;
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H + 24}`} role="img" aria-label="Daily accuracy for the last 30 days">
      {[0.5, 1].map((y) => (
        <g key={y}>
          <line x1={0} x2={W} y1={H - y * H} y2={H - y * H} stroke="var(--line)" strokeDasharray="2 4" />
          <text x={W} y={H - y * H - 3} textAnchor="end">{y * 100}%</text>
        </g>
      ))}
      <line x1={0} x2={W} y1={H} y2={H} stroke="var(--line-strong)" />
      {data.map((d, i) => (
        <g key={d.key}>
          <title>{`${d.key}: ${d.answered ? `${Math.round((d.accuracy ?? 0) * 100)}% of ${d.answered}` : 'no answers'}`}</title>
          {d.answered > 0 ? <rect x={i * bw + 2} width={bw - 4} y={H - (d.accuracy ?? 0) * H} height={Math.max(2, (d.accuracy ?? 0) * H)} fill={i === data.length - 1 ? 'var(--accent)' : 'var(--violet)'} /> : <rect x={i * bw + 2} width={bw - 4} y={H - 2} height={2} fill="var(--line)" />}
          {(i % 5 === 4 || i === data.length - 1) && <text x={i * bw + bw / 2} y={H + 16} textAnchor="middle">{fmtDate(d.key)}</text>}
        </g>
      ))}
    </svg>
  );
}

function MiniBars({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(1, ...values);
  return (
    <svg className="chart" viewBox="0 0 300 70" role="img" aria-label={`${label}: total ${values.reduce((s, v) => s + v, 0)}`}>
      {values.map((v, i) => (
        <rect key={i} x={i * 10 + 1} width={8} y={64 - (v / max) * 60} height={Math.max(1, (v / max) * 60)} fill={v ? 'var(--accent)' : 'var(--line)'} />
      ))}
    </svg>
  );
}
