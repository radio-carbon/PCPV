import { useApp } from '../app.tsx';
import { Icon } from '../icons.tsx';
import { fmtDate, Meter, PageHead, Segmented, Stat } from '../components.tsx';
import { CONSOLIDATION_SHARE, NEW_ITEM_SECONDS, REVIEW_SECONDS } from '../../core/engine/plan.ts';

export function Plan() {
  const app = useApp();
  const { plan, settings } = app;
  const introducedIds = [...app.records.keys()];
  return (
    <div className="page">
      <PageHead
        eyebrow="Study plan"
        title={`Day ${plan.dayNumber} of ${plan.planDays}`}
        lead={`Started ${fmtDate(settings.planStart)}. New items are spread over the first ${Math.round(plan.planDays * (1 - CONSOLIDATION_SHARE))} days; the rest is consolidation. Targets are recalculated daily from what is actually left, so a missed day never creates an impossible backlog.`}
        actions={<Segmented label="Plan length" value={settings.planDays} onChange={(v) => app.saveSettings({ planDays: v })} options={[{ value: 50, label: '50 days' }, { value: 75, label: '75 days' }, { value: 100, label: '100 days' }]} />}
      />

      <div className="statbar">
        <Stat label="New today" value={plan.newDoneToday} sub={`/ ${plan.newToday}`} note={settings.newPerDayOverride ? 'manual target' : 'auto target'} />
        <Stat label="Reviews today" value={plan.reviewsToday} note={plan.overdueBacklog ? `+${plan.overdueBacklog} queued` : `cap ${plan.reviewCap}/day`} />
        <Stat label="Est. time" value={plan.minutesNeeded} sub="min" note={`budget ${settings.minutesPerDay} min`} />
        <Stat label="Introduced" value={plan.introduced} sub={`/ ${app.eligible.length}`} note={`${plan.mastered} mastered · ${plan.onTrack ? 'on track' : `expected ≈ ${plan.expectedIntroducedByToday} by today`}`} />
      </div>

      {plan.overBudget && (
        <p className="notice">
          Today needs about {plan.minutesNeeded} minutes but your budget is {settings.minutesPerDay}. Do the reviews first; {plan.newTodayFits} new item(s) fit after them. Unfinished new items are spread over the remaining days automatically.
        </p>
      )}

      {!plan.sustainable && plan.remainingNew > 0 && (
        <p className="notice">
          Each new item brings about {plan.reviewsPerNew} reviews in its first month. At {settings.minutesPerDay} min a day that sustains about {plan.sustainableNewPerDay} new item(s) a day; this {plan.planDays}-day plan needs {plan.newToday}, which grows to roughly {plan.minutesForPlan} min a day once the reviews build up.{' '}
          {plan.fittingPlanDays && plan.fittingPlanDays !== plan.planDays ? `The ${plan.fittingPlanDays}-day plan fits your current budget.` : `Raising the budget to about ${plan.minutesForPlan} min keeps this plan.`}
        </p>
      )}

      <div className="split">
        <section className="panel stack">
          <div className="panel-head"><h2>Weekly checkpoints</h2></div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Week</th><th>Ends</th><th>Target introduced</th><th>Status</th></tr>
              </thead>
              <tbody>
                {plan.checkpoints.map((c) => (
                  <tr key={c.week}>
                    <td className="num">{c.week}</td>
                    <td>{fmtDate(c.day)}</td>
                    <td className="num">{c.targetIntroduced}</td>
                    <td>
                      <span className={`tag${c.status === 'done' ? ' accent' : c.status === 'missed' ? ' warn' : c.status === 'today' ? ' violet' : ''}`}>{c.status === 'missed' ? 'behind' : c.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            className="btn"
            disabled={introducedIds.length < 10}
            onClick={() => app.start('mixed', { entryIds: introducedIds, length: Math.min(20, introducedIds.length), label: 'Weekly checkpoint test' })}
          >
            <Icon name="target" size={16} /> Take a checkpoint test (cumulative, 20 q)
          </button>
          {introducedIds.length < 10 && <p className="xs faint">Unlocks after 10 items have been introduced.</p>}
        </section>

        <section className="stack">
          <section className="panel stack">
            <div className="panel-head"><h2>Milestones</h2></div>
            {plan.milestones.map((m) => (
              <div key={m.label} className="stack sm">
                <div className="row between small">
                  <span>{m.reached ? <span className="accent-text">✓ </span> : null}{m.label}</span>
                  <span className="num faint">{Math.min(plan.introduced, m.target)} / {m.target}</span>
                </div>
                <Meter value={Math.min(plan.introduced, m.target)} max={m.target} label={m.label} thin />
              </div>
            ))}
          </section>
          <section className="panel stack small">
            <div className="panel-head"><h2>Forecast</h2></div>
            <p>
              {plan.remainingNew === 0
                ? 'Every entry has been introduced. The rest is spaced review toward mastery.'
                : plan.forecastFinish
                  ? <>At your pace over the last 14 days, every entry will be introduced by <b>{fmtDate(plan.forecastFinish)}</b>.</>
                  : 'Study for a few days to get a completion forecast.'}
            </p>
            <p className="muted">Plan end: {fmtDate(new Date(`${settings.planStart}T00:00:00`).getTime() + (plan.planDays - 1) * 86_400_000)} · {plan.daysLeft} day(s) left · {plan.newDaysLeft} day(s) left for new items.</p>
            <p className="muted">Review load: each new item comes back about {plan.reviewsPerNew} times in its first month at your accuracy, so today’s pace settles at roughly {plan.steadyMinutes} min a day.</p>
            <p className="faint xs">Time estimates assume ~{NEW_ITEM_SECONDS}s per new item and ~{REVIEW_SECONDS}s per review.</p>
          </section>
        </section>
      </div>
    </div>
  );
}
