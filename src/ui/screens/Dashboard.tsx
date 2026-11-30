import { useMemo } from 'react';
import { masteryDistribution, streak } from '../../core/engine/analytics.ts';
import { TOPICS } from '../../core/engine/kb.ts';
import { masteryState } from '../../core/engine/mastery.ts';
import { MODES } from '../../core/engine/modes.ts';
import { dayKey } from '../../core/engine/srs.ts';
import { useApp } from '../app.tsx';
import { Icon } from '../icons.tsx';
import { MasteryBar, Meter, pct, Stat, TOPIC_HINT, TOPIC_LABEL } from '../components.tsx';

export function Dashboard() {
  const app = useApp();
  const { plan } = app;
  const ids = useMemo(() => app.eligible.map((e) => e.id), [app.eligible]);
  const dist = useMemo(() => masteryDistribution(ids, app.records, app.mistakes, app.policy), [ids, app.records, app.mistakes, app.policy]);
  const today = app.days.find((d) => d.day === dayKey(Date.now()));
  const st = streak(app.days, Date.now());
  const resumable = [...app.sessions].filter((s) => !s.finishedAt && s.answered < s.questionIds.length && Date.now() - s.startedAt < 7 * 86_400_000).sort((a, b) => b.startedAt - a.startedAt)[0];

  const topics = TOPICS.map((t) => {
    const list = app.eligible.filter((e) => e.topics[0] === t);
    const seen = list.filter((e) => app.records.has(e.id));
    const mastered = list.filter((e) => masteryState(app.records.get(e.id), app.policy, app.unresolved.has(e.id)) === 'mastered').length;
    const rs = app.responses.filter((r) => r.topic === t && r.format !== 'flashcard' && !r.ungraded);
    return { t, total: list.length, seen: seen.length, mastered, accuracy: rs.length ? rs.filter((r) => r.correct).length / rs.length : null, answered: rs.length };
  });

  const newLeft = Math.max(0, plan.newToday - plan.newDoneToday);
  type Rec = { title: string; why: string; action: () => void; label: string };
  let rec: Rec;
  if (!app.settings.diagnosticDone && app.records.size === 0) {
    rec = { title: 'Take the diagnostic', why: '20 questions across prepositions, prepositional collocations and prepositional verbs set your starting point and the order of new items. About 8 minutes.', action: () => app.start('diagnostic'), label: 'Start diagnostic' };
  } else if (plan.reviewsToday > 0) {
    rec = { title: `Revise ${plan.reviewsToday} due item${plan.reviewsToday === 1 ? '' : 's'}`, why: 'Reviewing on time is what turns short-term recall into durable memory. Most overdue first.', action: () => app.start('revision', { length: Math.min(20, plan.reviewsToday) }), label: 'Start revision' };
  } else if (newLeft > 0) {
    rec = { title: `Learn ${Math.min(newLeft, 8)} new construction${newLeft === 1 ? '' : 's'}`, why: `Today’s target is ${plan.newToday} new item${plan.newToday === 1 ? '' : 's'} (${plan.newDoneToday} done). Each gets a study card and a check question.`, action: () => app.start('learn', { length: Math.min(newLeft, 8) }), label: 'Learn new items' };
  } else {
    rec = { title: 'Standard quiz', why: 'Today’s targets are done. A 10-question mixed quiz consolidates what you know without adding load.', action: () => app.start('standard'), label: 'Start quiz' };
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow accent">
            {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} · Day {plan.dayNumber} of {plan.planDays}
          </span>
          <h1 className="display">Today</h1>
        </div>
        <div className="row">
          <span className="tag">{st} day streak</span>
          <span className={`tag ${plan.onTrack ? 'accent' : 'warn'}`}>{plan.onTrack ? 'On track' : 'Behind plan — targets adjusted'}</span>
        </div>
      </header>

      {resumable && (
        <div className="notice ok row between">
          <span>
            <b>Unfinished session:</b> {(resumable.config?.label as string) ?? MODES[resumable.mode].title} — {resumable.answered} of {resumable.questionIds.length} answered.
          </span>
          <a className="btn sm primary" href={`#/session/${resumable.id}`}>Resume</a>
        </div>
      )}

      <section className="hero">
        <div className="hero-main">
          <span className="eyebrow accent">Next recommended</span>
          <h2 className="display" style={{ fontSize: 'clamp(2rem, 4.5vw, 3rem)' }}>{rec.title}</h2>
          <p className="lead">{rec.why}</p>
          <div className="row">
            <button className="btn primary lg" onClick={rec.action}>
              <Icon name="play" size={18} /> {rec.label}
            </button>
            <button className="btn ghost" onClick={() => app.start('standard')}>Standard quiz (10)</button>
          </div>
        </div>
        <div className="hero-side">
          <span className="eyebrow">Today’s plan</span>
          <div className="stack">
            <div className="stack sm">
              <div className="row between small"><span>New items</span><span className="num">{plan.newDoneToday} / {plan.newToday}</span></div>
              <Meter value={plan.newDoneToday} max={Math.max(1, plan.newToday)} label="New items today" />
            </div>
            <div className="stack sm">
              <div className="row between small"><span>Reviews due</span><span className="num">{plan.dueToday}</span></div>
              <Meter value={today?.answered ?? 0} max={Math.max(1, plan.reviewsToday + plan.newToday)} label="Answers today" thin />
            </div>
            <p className="small muted">
              About <b className="num">{plan.minutesNeeded}</b> min of work · budget {app.settings.minutesPerDay} min
              {plan.overBudget && <span className="warn-text"> — more than your budget; do reviews first, new items fit: {plan.newTodayFits}.</span>}
            </p>
            {plan.overdueBacklog > 0 && <p className="small warn-text">{plan.overdueBacklog} older reviews are queued for the coming days (capped at {plan.reviewCap}/day so nothing piles up).</p>}
          </div>
        </div>
      </section>

      <div className="statbar">
        <Stat label="Answered today" value={today?.answered ?? 0} note={today && today.answered ? `${pct(today.correct / today.answered)} correct` : 'Nothing yet today'} />
        <Stat label="Due today" value={plan.dueToday} note={plan.dueNext7[1] ? `${plan.dueNext7[1]} more tomorrow` : 'none queued for tomorrow'} />
        <Stat label="Introduced" value={plan.introduced} sub={`/ ${app.eligible.length}`} note={`${plan.remainingNew} still new`} />
        <Stat label="Mastered" value={dist.mastered} sub={`/ ${app.eligible.length}`} note={`${dist.provisional} provisional`} />
      </div>

      <div className="split">
        <section className="panel">
          <div className="panel-head">
            <h2>Mastery across the database</h2>
            <a className="linkbtn small" href="#/analytics">Analytics</a>
          </div>
          <MasteryBar dist={dist} />
          <p className="small faint" style={{ marginTop: 'var(--s3)' }}>
            Mastered = correct on {app.settings.masteryMinSessions}+ separate days, on {app.settings.masteryMinFormats}+ different sentences, with a review interval of {app.settings.masteryMinIntervalDays}+ days and no open mistake. One right answer never counts as mastery.
          </p>
        </section>
        <section className="panel">
          <div className="panel-head">
            <h2>Next 7 days</h2>
            <a className="linkbtn small" href="#/plan">Plan</a>
          </div>
          <Forecast values={plan.dueNext7} />
        </section>
      </div>

      <section className="stack">
        <span className="section-label">Topic proficiency</span>
        <div className="grid grid-6">
          {topics.map((t) => (
            <a key={t.t} className="panel stack" href={`#/practice?topic=${t.t}`} style={{ textDecoration: 'none' }}>
              <div className="row between">
                <h3>{TOPIC_LABEL[t.t]}</h3>
                <span className="num xs faint">{t.total} applications</span>
              </div>
              <span className="xs faint">{TOPIC_HINT[t.t]}</span>
              {/* Pinned to the bottom so the meters line up across cards whose titles wrap. */}
              <div className="row" style={{ alignItems: 'baseline', marginTop: 'auto' }}>
                <span className="stat-value">{pct(t.accuracy)}</span>
                <span className="small faint">accuracy · {t.answered} answers</span>
              </div>
              <Meter value={t.seen} max={t.total} label={`${TOPIC_LABEL[t.t]} introduced`} />
              <span className="small muted">
                {t.seen} introduced · {t.mastered} mastered
              </span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}

function Forecast({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <div className="stack sm">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, alignItems: 'end', height: 120 }} role="img" aria-label={`Reviews due over the next 7 days: ${values.join(', ')}`}>
        {values.map((v, i) => (
          <div key={i} className="stack sm" style={{ alignItems: 'center', justifyContent: 'flex-end', height: '100%', gap: 4 }}>
            <span className="num xs">{v}</span>
            <i style={{ display: 'block', width: '100%', height: `${(v / max) * 80}%`, minHeight: 2, background: i === 0 ? 'var(--accent)' : 'var(--violet)' }} />
          </div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>
        {values.map((_, i) => (
          <span key={i} className="xs faint mono" style={{ textAlign: 'center' }}>
            {i === 0 ? 'Today' : new Date(Date.now() + i * 86_400_000).toLocaleDateString(undefined, { weekday: 'short' })}
          </span>
        ))}
      </div>
    </div>
  );
}
