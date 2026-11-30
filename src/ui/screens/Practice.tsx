import { useEffect, useMemo, useState } from 'react';
import type { CategoryId, Difficulty, ModeId, Topic } from '../../core/types.ts';
import { TOPICS } from '../../core/engine/kb.ts';
import { MODES } from '../../core/engine/modes.ts';
import { CATEGORY_LABEL } from '../../core/import/psf.ts';
import { dueEntries, untestedTwice, weakEntries } from '../../core/engine/session.ts';
import { useApp, type StartOptions } from '../app.tsx';
import { useRoute } from '../router.ts';
import { Icon } from '../icons.tsx';
import { Chips, DIFFICULTY_LABEL, Field, PageHead, Segmented, TOPIC_LABEL } from '../components.tsx';

const ORDER: ModeId[] = ['standard', 'quick', 'topic', 'weakness', 'revision', 'coverage', 'mixed', 'exam', 'notebook', 'mastery'];


export function Practice() {
  const app = useApp();
  const { query } = useRoute();
  const [mode, setMode] = useState<ModeId | null>(query.get('topic') ? 'topic' : null);
  const counts = useMemo(() => {
    const ctx = app.ctx(1);
    return {
      due: dueEntries(ctx, app.eligible).length,
      weak: weakEntries(ctx, app.eligible.filter((e) => app.records.has(e.id))).length,
      notebook: app.mistakes.filter((m) => !m.resolved).length,
      coverage: untestedTwice(ctx, app.eligible).length,
    };
  }, [app.eligible, app.records, app.mistakes]);

  const badge = (m: ModeId) => (m === 'revision' ? counts.due : m === 'weakness' ? counts.weak : m === 'notebook' ? counts.notebook : m === 'coverage' ? counts.coverage : null);

  return (
    <div className="page">
      <PageHead eyebrow="Practice" title="Choose a mode" lead="Every mode asks typed fill-in-the-blank questions from the PSF question bank — no options, no hints — and updates the same review schedule. Pick by purpose, not by habit." />
      {mode && <Config mode={mode} initialTopic={query.get('topic') as Topic | null} onClose={() => setMode(null)} />}
      <div className="modes">
        {ORDER.map((m) => {
          const d = MODES[m];
          const n = badge(m);
          return (
            <button
              key={m}
              className={`mode${m === 'standard' ? ' featured' : ''}`}
              onClick={() => (m === 'standard' ? app.start('standard') : setMode(m))}
              aria-label={`${d.title}: ${d.purpose}`}
            >
              <span className="row between">
                <span className="mode-code">{d.code}</span>
                {n !== null && <span className={`tag${n ? ' accent' : ''}`}>{n} {m === 'coverage' ? 'open' : 'ready'}</span>}
              </span>
              <h3>{d.title}</h3>
              <p>{d.purpose}</p>
              <span className="mode-go"><Icon name="right" /></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Config({ mode, initialTopic, onClose }: { mode: ModeId; initialTopic: Topic | null; onClose: () => void }) {
  const app = useApp();
  const d = MODES[mode];
  const [length, setLength] = useState(mode === 'quick' ? app.settings.quickLength : d.defaultLength);
  const [topics, setTopics] = useState<Topic[]>(initialTopic ? [initialTopic] : []);
  const [difficulty, setDifficulty] = useState<Difficulty[]>([]);
  const [category, setCategory] = useState<CategoryId | ''>('');
  const [pattern, setPattern] = useState('');
  const [preset, setPreset] = useState<'icse' | 'custom'>('icse');
  const [minutes, setMinutes] = useState(15);
  const [feedback, setFeedback] = useState<'end' | 'immediate'>('end');
  const [marks, setMarks] = useState(1);
  const [negative, setNegative] = useState(0);
  const [dist, setDist] = useState<Record<Topic, number>>({ preposition: 60, collocation: 0, 'phrasal-verb': 20, 'prepositional-verb': 10, 'phrasal-prepositional-verb': 10, 'sentence-construction': 0 });
  useEffect(() => {
    document.getElementById('mode-config')?.scrollIntoView({ block: 'nearest' });
  }, [mode]);

  const start = () => {
    const opts: StartOptions = { length };
    if (topics.length) opts.topics = topics;
    if (difficulty.length) opts.difficulty = difficulty;
    if (mode === 'topic') {
      if (category) opts.categories = [category];
      if (pattern.trim()) opts.pattern = pattern.trim();
    }
    if (mode === 'exam') {
      if (preset === 'icse') {
        Object.assign(opts, { length: 8, minutes: 6, feedback: 'end', marks: 0.5, negative: 0, examPattern: true, label: 'ICSE-style blanks (8 × ½ mark)' });
      } else {
        Object.assign(opts, { minutes, feedback, marks, negative, distribution: dist, label: `Timed exam (${length} q · ${minutes} min)` });
      }
    }
    if (mode === 'quick') void app.saveSettings({ quickLength: length });
    void app.start(mode, opts);
  };

  const lengths = mode === 'quick' ? [3, 5, 8, 10, 15, 20] : [5, 8, 10, 12, 15, 20, 30];

  return (
    <section id="mode-config" className="panel accent stack lg" aria-label={`${d.title} settings`}>
      <div className="row between">
        <div className="stack sm">
          <span className="eyebrow accent">Mode {d.code}</span>
          <h2 className="title">{d.title}</h2>
          <p className="muted small">{d.purpose}</p>
        </div>
        <button className="btn ghost sm" onClick={onClose} aria-label="Close settings"><Icon name="x" size={16} /></button>
      </div>

      {mode === 'exam' && (
        <div className="stack sm">
          <span className="eyebrow">Format</span>
          <Segmented label="Exam format" value={preset} onChange={setPreset} options={[{ value: 'icse', label: 'ICSE blanks preset' }, { value: 'custom', label: 'Custom exam' }]} />
          <p className="small muted">
            {preset === 'icse'
              ? 'Mirrors the format of CISCE specimen Paper 1, Q5(ii) “Fill in the blanks with appropriate words”: 8 blanks, ½ mark each, 6 minutes, answers revealed at the end. Questions are generated from the database — this is not an official paper.'
              : 'Set the duration, size, topic mix, difficulty and marking. Feedback can wait until the end, as in a real exam.'}
          </p>
        </div>
      )}

      {(mode !== 'exam' || preset === 'custom') && d.configurableLength && (
        <div className="stack sm">
          <span className="eyebrow">Questions</span>
          <Segmented label="Number of questions" value={length} onChange={setLength} options={lengths.map((n) => ({ value: n, label: String(n) }))} />
        </div>
      )}

      {mode === 'exam' && preset === 'custom' && (
        <div className="grid grid-2">
          <Field label="Duration (minutes)">{(id) => <input id={id} className="input" type="number" min={2} max={120} value={minutes} onChange={(e) => setMinutes(Math.max(2, Math.min(120, Number(e.target.value) || 2)))} />}</Field>
          <div className="field">
            <span className="label">Feedback</span>
            <Segmented label="Feedback timing" value={feedback} onChange={setFeedback} options={[{ value: 'end', label: 'At the end' }, { value: 'immediate', label: 'After each' }]} />
          </div>
          <Field label="Marks per correct answer">{(id) => <input id={id} className="input" type="number" min={0.5} step={0.5} max={10} value={marks} onChange={(e) => setMarks(Math.max(0.5, Number(e.target.value) || 1))} />}</Field>
          <Field label="Negative marks per wrong answer">{(id) => <input id={id} className="input" type="number" min={0} step={0.25} max={5} value={negative} onChange={(e) => setNegative(Math.max(0, Number(e.target.value) || 0))} />}</Field>
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <span className="label">Topic mix (relative weights)</span>
            {TOPICS.map((t) => (
              <div key={t} className="hbar">
                <label htmlFor={`w-${t}`}>{TOPIC_LABEL[t]}</label>
                <input id={`w-${t}`} type="range" min={0} max={100} step={10} value={dist[t]} onChange={(e) => setDist({ ...dist, [t]: Number(e.target.value) })} style={{ accentColor: 'var(--accent)' }} />
                <span className="num small">{dist[t]}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {['topic', 'quick', 'coverage', 'mixed', 'mastery', 'weakness'].includes(mode) || (mode === 'exam' && preset === 'custom') ? (
        <div className="grid grid-2">
          {mode !== 'exam' && (
            <div className="field">
              <span className="label">Topics</span>
              <Chips label="Topics" values={topics} onChange={setTopics} options={TOPICS.map((t) => ({ value: t, label: TOPIC_LABEL[t]! }))} />
            </div>
          )}
          <div className="field">
            <span className="label">Difficulty</span>
            <Chips label="Difficulty" values={difficulty} onChange={setDifficulty} options={([1, 2, 3] as Difficulty[]).map((x) => ({ value: x, label: DIFFICULTY_LABEL[x]! }))} />
          </div>
          {mode === 'topic' && (
            <>
              <Field label="Category">
                {(id) => (
                  <select id={id} className="select" value={category} onChange={(e) => setCategory(e.target.value as CategoryId | '')}>
                    <option value="">Any category</option>
                    {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Grammatical pattern contains" hint="e.g. “-ing”, “separable”, “+ of +”, “to-inf”">
                {(id) => <input id={id} className="input" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="Any pattern" />}
              </Field>
            </>
          )}
        </div>
      ) : null}

      <div className="row">
        <button className="btn primary lg" onClick={start}>
          <Icon name="play" size={18} /> Start {d.title}
        </button>
        <span className="small faint">Unavailable selections explain why instead of starting an empty session.</span>
      </div>
    </section>
  );
}
