import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { MasteryState } from '../core/types.ts';
import { MASTERY_LABEL, MASTERY_ORDER } from '../core/engine/mastery.ts';
import { Icon, type IconName } from './icons.tsx';

export function PageHead({ eyebrow, title, lead, actions }: { eyebrow: string; title: ReactNode; lead?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <span className="eyebrow accent">{eyebrow}</span>
        <h1 className="display">{title}</h1>
        {lead && <p className="lead">{lead}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  );
}

export function Stat({ label, value, sub, note }: { label: string; value: ReactNode; sub?: ReactNode; note?: ReactNode }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        {value}
        {sub !== undefined && <small> {sub}</small>}
      </span>
      {note && <span className="stat-note">{note}</span>}
    </div>
  );
}

export function Meter({ value, max = 1, label, thin, color }: { value: number; max?: number; label: string; thin?: boolean; color?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={`meter${thin ? ' thin' : ''}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <i style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

export const MASTERY_COLOR: Record<MasteryState, string> = {
  new: 'var(--m-new)',
  learning: 'var(--m-learning)',
  reviewing: 'var(--m-reviewing)',
  provisional: 'var(--m-provisional)',
  mastered: 'var(--m-mastered)',
  attention: 'var(--m-attention)',
};

export function MasteryBar({ dist }: { dist: Record<MasteryState, number> }) {
  const total = MASTERY_ORDER.reduce((s, k) => s + dist[k], 0);
  return (
    <div className="stack sm">
      <div className="stacked" role="img" aria-label={MASTERY_ORDER.map((k) => `${MASTERY_LABEL[k]} ${dist[k]}`).join(', ')}>
        {MASTERY_ORDER.filter((k) => dist[k] > 0).map((k) => (
          <i key={k} style={{ width: `${(dist[k] / Math.max(1, total)) * 100}%`, background: MASTERY_COLOR[k] }} title={`${MASTERY_LABEL[k]}: ${dist[k]}`} />
        ))}
      </div>
      <div className="legend">
        {MASTERY_ORDER.map((k) => (
          <span key={k}>
            <i className="dot" style={{ background: MASTERY_COLOR[k] }} />
            {MASTERY_LABEL[k]} <b className="num">{dist[k]}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

export function MasteryTag({ state }: { state: MasteryState }) {
  return (
    <span className="tag" style={{ borderColor: MASTERY_COLOR[state], color: state === 'new' ? 'var(--ink-3)' : MASTERY_COLOR[state] }}>
      <i className="dot" style={{ background: MASTERY_COLOR[state] }} />
      {MASTERY_LABEL[state]}
    </span>
  );
}

export function Empty({ icon = 'info', title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      <div className="stack" style={{ alignItems: 'center' }}>
        <div className="loading-bar" />
        <span className="eyebrow">{label}</span>
      </div>
    </div>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chips<T extends string | number>({ values, options, onChange, label }: { values: T[]; options: { value: T; label: string }[]; onChange: (v: T[]) => void; label: string }) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((o) => {
        const on = values.includes(o.value);
        return (
          <button key={String(o.value)} type="button" className="chip" aria-pressed={on} onClick={() => onChange(on ? values.filter((v) => v !== o.value) : [...values, o.value])}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: (id: string) => ReactNode; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <span className="xs faint">{hint}</span>}
    </div>
  );
}

/** Modal confirmation. With `word`, the user must type it to enable the action. */
export function Confirm({ title, children, confirmLabel, danger, word, onConfirm, onCancel }: { title: string; children: ReactNode; confirmLabel: string; danger?: boolean; word?: string; onConfirm: () => void; onCancel: () => void }) {
  const [typed, setTyped] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      prev?.focus();
    };
  }, [onCancel]);
  return (
    <div className="dialog-backdrop" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div ref={ref} className={`dialog${danger ? ' danger' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id}>
        <h2 id={id} className="title">{title}</h2>
        <div className="stack muted">{children}</div>
        {word && (
          <div className="field">
            <label htmlFor={`${id}-w`}>Type {word} to confirm</label>
            <input id={`${id}-w`} className="input mono" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
          <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} disabled={!!word && typed !== word} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export const pct = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);

export const TOPIC_LABEL: Record<string, string> = {
  preposition: 'Prepositions',
  collocation: 'Prepositional collocations',
  'phrasal-verb': 'Phrasal verbs',
  'prepositional-verb': 'Prepositional verbs',
  'phrasal-prepositional-verb': 'Phrasal-prepositional verbs',
  'sentence-construction': 'Sentence construction',
  // Topic of the retired v1 database; only seen in archived history.
  usage: 'Word usage (retired)',
};

/** Short name for an entry: its headword, or the construction itself where the row has none. */
export const entryLabel = (e: { headword: string; term: string }) => e.headword || (e.term.length > 34 ? `${e.term.slice(0, 32)}…` : e.term);

/** One-line examples so the group names never need a grammar lesson. */
export const TOPIC_HINT: Record<string, string> = {
  preposition: 'depend on · interested in',
  collocation: 'pay attention to · in charge of',
  'phrasal-verb': 'call off · break down',
  'prepositional-verb': 'look after · account for',
  'phrasal-prepositional-verb': 'put up with · look forward to',
  'sentence-construction': 'on -ing · in spite of · too … for',
};

export const RELEVANCE_LABEL: Record<string, string> = {
  'icse-exam-pattern': 'ICSE syllabus topic',
  'high-frequency': 'General usage',
  supplementary: 'Supplementary',
};

export const DIFFICULTY_LABEL: Record<number, string> = { 1: 'Foundation', 2: 'Intermediate', 3: 'Advanced' };

export const FORMAT_LABEL: Record<string, string> = {
  'blank-mcq': 'Fill the blank (choice)',
  'blank-typed': 'Fill in the blank (typed)',
  'meaning-mcq': 'Meaning in context',
  'term-mcq': 'Expression from meaning',
  'error-correction': 'Error correction',
  separability: 'Word order',
  'curated-mcq': 'ICSE-style item',
  flashcard: 'Self-rated recall',
};

/** Renders a sentence with ___ as a visible blank, optionally filled in. */
export function Sentence({ text, fill, state }: { text: string; fill?: string; state?: 'ok' | 'bad' }) {
  const parts = text.split('___');
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          {p}
          {i < parts.length - 1 && (
            <span className={`blank${state ? ` filled-${state}` : ''}`} aria-label={fill ? `blank: ${fill}` : 'blank'}>
              {fill ?? ' '}
            </span>
          )}
        </span>
      ))}
    </>
  );
}

export function fmtDate(key: string | number): string {
  const d = typeof key === 'number' ? new Date(key) : new Date(`${key}T00:00:00`);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
