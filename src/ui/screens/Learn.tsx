import { useMemo, useState } from 'react';
import type { Topic } from '../../core/types.ts';
import { TOPICS } from '../../core/engine/kb.ts';
import { newOrder } from '../../core/engine/session.ts';
import { useApp } from '../app.tsx';
import { Icon } from '../icons.tsx';
import { Chips, DIFFICULTY_LABEL, Empty, PageHead, Segmented, TOPIC_LABEL } from '../components.tsx';

export function Learn() {
  const app = useApp();
  const { plan } = app;
  const [topics, setTopics] = useState<Topic[]>([]);
  const left = Math.max(0, plan.newToday - plan.newDoneToday);
  const [count, setCount] = useState(Math.min(8, Math.max(3, left || 5)));
  const upcoming = useMemo(() => {
    const unseen = app.eligible.filter((e) => !app.records.has(e.id) && (!topics.length || e.topics.some((t) => topics.includes(t))));
    return newOrder(app.ctx(1), unseen);
  }, [app.eligible, app.records, topics]);

  return (
    <div className="page">
      <PageHead
        eyebrow="Learn"
        title="New constructions"
        lead="Each item opens with a study card — meaning, grammar pattern, examples and the classic mistake — followed by one check question. Items you get right return tomorrow; misses return in minutes."
      />

      <div className="split">
        <section className="panel strong stack lg">
          <div className="stack sm">
            <span className="eyebrow">Today</span>
            <p className="title">
              <span className="num accent-text">{plan.newDoneToday}</span> of <span className="num">{plan.newToday}</span> new items done
            </p>
            {left === 0 && plan.newToday > 0 && <p className="small muted">Today’s target is met. Learning more is fine — the plan will simply ease tomorrow’s target.</p>}
          </div>
          <div className="stack sm">
            <span className="eyebrow">Session size</span>
            <Segmented label="Session size" value={count} onChange={setCount} options={[3, 5, 8, 12, 15].map((n) => ({ value: n, label: String(n) }))} />
          </div>
          <div className="stack sm">
            <span className="eyebrow">Focus (optional)</span>
            <Chips label="Topics" values={topics} onChange={setTopics} options={TOPICS.map((t) => ({ value: t, label: TOPIC_LABEL[t]! }))} />
          </div>
          <button className="btn primary lg" disabled={!upcoming.length} onClick={() => app.start('learn', { length: count, topics: topics.length ? topics : undefined })}>
            <Icon name="play" size={18} /> Learn {Math.min(count, upcoming.length)} new item{count === 1 ? '' : 's'}
          </button>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Up next</h2>
            <span className="num xs faint">{upcoming.length} not yet introduced</span>
          </div>
          {upcoming.length === 0 ? (
            <Empty icon="check" title="Everything has been introduced">Keep revising — mastery comes from spaced, repeated success.</Empty>
          ) : (
            <div className="list">
              {upcoming.slice(0, count).map((e) => (
                <a key={e.id} className="list-item" href={`#/explore/${e.id}`}>
                  <span className="grow">
                    <span className="truncate" style={{ display: 'block', fontWeight: 600 }}>{e.term}</span>
                    <span className="xs faint truncate" style={{ display: 'block' }}>{e.meaning}</span>
                  </span>
                  <span className="tag">{DIFFICULTY_LABEL[e.difficulty]}</span>
                </a>
              ))}
            </div>
          )}
          <p className="xs faint" style={{ marginTop: 'var(--s3)' }}>
            Order: foundation first, ICSE exam-pattern items before supplementary ones, weaker diagnostic topics earlier.
          </p>
        </section>
      </div>
    </div>
  );
}
