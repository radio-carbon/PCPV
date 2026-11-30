import { useState } from 'react';
import { dayKey } from '../../core/engine/srs.ts';
import { useApp } from '../app.tsx';
import { navigate } from '../router.ts';
import { Icon } from '../icons.tsx';
import { Field, Segmented } from '../components.tsx';

export function Welcome() {
  const app = useApp();
  const [days, setDays] = useState<50 | 75 | 100>(app.settings.planDays);
  const [minutes, setMinutes] = useState(app.settings.minutesPerDay);
  const total = app.eligible.length;
  const perDay = Math.ceil(total / Math.round(days * 0.85));

  const save = async () => app.saveSettings({ planDays: days, minutesPerDay: minutes, planStart: dayKey(Date.now()), onboarded: true });

  return (
    <div className="page page-narrow">
      <header className="stack lg">
        <span className="eyebrow accent">Welcome to PCPV</span>
        <h1 className="display">Prepositions, collocations &amp; phrasal verbs — learned for good.</h1>
        <p className="lead">
          {total.toLocaleString()} validated constructions, an exam-style question engine and a spaced-repetition scheduler. Everything runs and is saved in this browser — no account, no internet needed after loading.
        </p>
      </header>

      <section className="grid grid-3">
        {[
          ['learn', 'Learn', 'Study cards for new constructions, each followed by a check.'],
          ['revision', 'Revise', 'Items come back just before you would forget them.'],
          ['target', 'Master', 'Mastery needs repeated success on separate days, in at least two different sentences.'],
        ].map(([icon, h, p]) => (
          <div key={h} className="panel stack sm">
            <Icon name={icon as 'learn'} size={24} style={{ color: 'var(--accent)' }} />
            <h3>{h}</h3>
            <p className="small muted">{p}</p>
          </div>
        ))}
      </section>

      <section className="panel strong stack lg">
        <h2 className="title">Your plan</h2>
        <div className="stack sm">
          <span className="eyebrow">Finish the database in</span>
          <Segmented label="Plan length" value={days} onChange={setDays} options={[{ value: 50, label: '50 days' }, { value: 75, label: '75 days' }, { value: 100, label: '100 days' }]} />
          <p className="small muted">
            ≈ <b className="num">{perDay}</b> new items a day for the first {Math.round(days * 0.85)} days, then {days - Math.round(days * 0.85)} days of consolidation. Missed days are absorbed automatically.
          </p>
        </div>
        <Field label="Minutes per day" hint="Used to warn you when today’s load exceeds your time; you can change it any time in Settings.">
          {(id) => (
            <select id={id} className="select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {[15, 20, 30, 45, 60, 90].map((m) => (
                <option key={m} value={m}>{m} minutes</option>
              ))}
            </select>
          )}
        </Field>
      </section>

      <div className="row">
        <button
          className="btn primary lg"
          onClick={async () => {
            await save();
            await app.start('diagnostic');
          }}
        >
          Take the 20-question diagnostic <Icon name="right" size={18} />
        </button>
        <button
          className="btn ghost"
          onClick={async () => {
            await save();
            navigate('/');
          }}
        >
          Skip for now
        </button>
      </div>
      <p className="small muted">
        Moving from another device or restoring after a reset? <a className="linkbtn" href="#/settings">Restore from a backup file</a>.
      </p>
      <p className="small faint">The diagnostic is optional and short. It sets a provisional baseline per topic and decides which new items come first; it does not lock anything.</p>
    </div>
  );
}
