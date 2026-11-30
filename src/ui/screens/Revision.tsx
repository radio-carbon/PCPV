import { useMemo } from 'react';
import type { Entry } from '../../core/types.ts';
import { dueEntries, weakEntries } from '../../core/engine/session.ts';
import { DAY, startOfDay } from '../../core/engine/srs.ts';
import { masteryState } from '../../core/engine/mastery.ts';
import { useApp } from '../app.tsx';
import { Icon } from '../icons.tsx';
import { Empty, fmtDate, MasteryTag, PageHead, Stat } from '../components.tsx';

export function Revision() {
  const app = useApp();
  const now = Date.now();
  const data = useMemo(() => {
    const ctx = app.ctx(1);
    const due = dueEntries(ctx, app.eligible);
    const today = startOfDay(now);
    const overdue = due.filter((e) => (app.records.get(e.id)!.due ?? now) < today);
    const dueToday = due.filter((e) => !overdue.includes(e));
    const weak = weakEntries(ctx, app.eligible.filter((e) => app.records.has(e.id)));
    const recent = [...app.mistakes].sort((a, b) => b.lastMissed - a.lastMissed).filter((m) => now - m.lastMissed < 7 * DAY).slice(0, 12);
    const confusing = [...app.mistakes].filter((m) => m.misses >= 2).sort((a, b) => b.misses - a.misses).slice(0, 12);
    return { due, overdue, dueToday, weak, recent, confusing };
  }, [app.eligible, app.records, app.mistakes]);

  return (
    <div className="page">
      <PageHead
        eyebrow="Revision"
        title="What needs you today"
        lead="Due items first, most overdue relative to their interval. Missed items return in minutes; correct ones move further out."
        actions={
          <button className="btn primary lg" disabled={!data.due.length} onClick={() => app.start('revision', { length: Math.min(20, data.due.length) })}>
            <Icon name="play" size={18} /> Revise {Math.min(20, data.due.length)} now
          </button>
        }
      />
      <div className="statbar">
        <Stat label="Due today" value={data.dueToday.length} />
        <Stat label="Overdue" value={data.overdue.length} note={data.overdue.length ? 'from earlier days' : 'none'} />
        <Stat label="Weak constructions" value={data.weak.length} />
        <Stat label="Open mistakes" value={app.mistakes.filter((m) => !m.resolved).length} />
      </div>

      <div className="grid grid-2">
        <EntryList title="Overdue" entries={data.overdue} empty="Nothing overdue." />
        <EntryList title="Due today" entries={data.dueToday} empty="No reviews due today." />
      </div>

      <section className="panel stack">
        <div className="panel-head">
          <h2>Weak constructions</h2>
          <button className="btn sm" disabled={!data.weak.length} onClick={() => app.start('weakness')}>Weakness Trainer</button>
        </div>
        <EntryRows entries={data.weak.slice(0, 15)} empty="No weak spots yet. They appear when you miss an item more than once." />
      </section>

      <div className="grid grid-2">
        <section className="panel stack">
          <div className="panel-head">
            <h2>Recently missed</h2>
            <a className="linkbtn small" href="#/notebook">Notebook</a>
          </div>
          {data.recent.length ? (
            <div className="list">
              {data.recent.map((m) => (
                <a key={m.id} className="list-item" href={`#/explore/${m.entryId}`}>
                  <span className="grow">
                    <span className="truncate" style={{ display: 'block' }}>{m.prompt.replace('___', `[${m.expected}]`)}</span>
                    <span className="xs faint mono">you: {m.given} · {fmtDate(m.lastMissed)}</span>
                  </span>
                  {m.resolved && <span className="tag accent">resolved</span>}
                </a>
              ))}
            </div>
          ) : (
            <Empty icon="check" title="No misses this week" />
          )}
        </section>
        <section className="panel stack">
          <div className="panel-head"><h2>Repeated confusion</h2></div>
          {data.confusing.length ? (
            <div className="list">
              {data.confusing.map((m) => (
                <a key={m.id} className="list-item" href={`#/explore/${m.entryId}`}>
                  <span className="grow truncate">{app.index.byId.get(m.entryId)?.term}</span>
                  <span className="tag bad">{m.misses}× missed</span>
                </a>
              ))}
            </div>
          ) : (
            <Empty icon="check" title="Nothing repeatedly missed" />
          )}
        </section>
      </div>
    </div>
  );

  function EntryList({ title, entries, empty }: { title: string; entries: Entry[]; empty: string }) {
    return (
      <section className="panel stack">
        <div className="panel-head">
          <h2>{title}</h2>
          <span className="num xs faint">{entries.length}</span>
        </div>
        <EntryRows entries={entries.slice(0, 12)} empty={empty} />
        {entries.length > 12 && <p className="xs faint">+ {entries.length - 12} more</p>}
      </section>
    );
  }

  function EntryRows({ entries, empty }: { entries: Entry[]; empty: string }) {
    if (!entries.length) return <p className="small faint">{empty}</p>;
    return (
      <div className="list">
        {entries.map((e) => {
          const r = app.records.get(e.id);
          return (
            <a key={e.id} className="list-item" href={`#/explore/${e.id}`}>
              <span className="grow">
                <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{e.term}</span>
                <span className="xs faint mono">{r?.due ? `due ${fmtDate(r.due)}` : ''} · {r?.failures ?? 0} miss{(r?.failures ?? 0) === 1 ? '' : 'es'}</span>
              </span>
              <MasteryTag state={masteryState(r, app.policy, app.unresolved.has(e.id))} />
            </a>
          );
        })}
      </div>
    );
  }
}
