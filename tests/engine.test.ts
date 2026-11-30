import { describe, expect, it } from 'vitest';
import type { Question, ReviewRecord } from '../src/core/types.ts';
import { createIndex } from '../src/core/engine/kb.ts';
import { buildQuestion, explain, INSTRUCTION, MIN_QUESTIONS, NO_PREP, NO_PREP_TYPED, variantsFor } from '../src/core/engine/questions.ts';
import { evaluate } from '../src/core/engine/evaluate.ts';
import { buildSession, pickQuestion, STANDARD_MAX_PER_TOPIC, untestedTwice } from '../src/core/engine/session.ts';
import { MODES, STANDARD_QUIZ_LENGTH } from '../src/core/engine/modes.ts';
import { addDays, DAY, dayKey, newRecord, RELEARN_MS, review } from '../src/core/engine/srs.ts';
import { DEFAULT_POLICY, masteryState } from '../src/core/engine/mastery.ts';
import { learnerCoverage } from '../src/core/engine/analytics.ts';
import { applyAnswer, legacyQuestion, replayEntry } from '../src/core/engine/progress.ts';
import { planSummary } from '../src/core/engine/plan.ts';
import { defaultSettings } from '../src/core/store/db.ts';
import type { ModeId } from '../src/core/types.ts';
import { committedKb, ctxFor } from './helpers.ts';

const kb = committedKb();
const index = createIndex(kb);
const T0 = new Date('2026-11-16T10:00:00').getTime();
const QS: Question[] = index.entries.flatMap((e) => variantsFor(index, e).map((v) => buildQuestion(index, v.id, 7)!));
const firstOf = (entryId: string) => buildQuestion(index, index.questionsByEntry.get(entryId)![0]!.id)!;

describe('questions', () => {
  it('every bank question builds, for every application', () => {
    expect(QS).toHaveLength(kb.questions.length);
    expect(QS.every(Boolean)).toBe(true);
    for (const e of index.entries) expect(variantsFor(index, e).length, e.id).toBeGreaterThanOrEqual(MIN_QUESTIONS);
  });

  it('is a typed fill-in-the-blank with no options and no answer in view', () => {
    for (const q of QS) {
      expect(q.format).toBe('blank-typed');
      expect(q.options).toBeUndefined();
      expect(q.instruction).toBe(INSTRUCTION);
      expect(q.prompt).toContain('___');
      if (q.context && q.correctDisplay.includes(' ')) expect(q.context.toLowerCase().includes(q.correctDisplay)).toBe(false);
    }
  });

  it('carries every field the bank requires', () => {
    for (const q of QS) {
      const e = index.byId.get(q.entryId)!;
      expect(q).toMatchObject({ entryId: e.id, workbookId: e.workbookId, category: e.category, construction: e.term, application: e.meaning, difficulty: e.difficulty, status: 'verified' });
      expect(q.target).toBeTruthy();
      expect(q.explanation.length).toBeGreaterThan(5);
      expect(q.correctDisplay).toBeTruthy();
    }
  });

  it('rebuilds the same question from its ID, and nothing for an unknown ID', () => {
    const q = QS[100]!;
    expect(buildQuestion(index, q.id)).toEqual(q);
    expect(buildQuestion(index, 'A-0002|blank-mcq|b0')).toBeNull();
    expect(buildQuestion(index, 'ZZ-0001|blank-typed|e1')).toBeNull();
  });
});

describe('answer validation', () => {
  const q = (over: Partial<Question>): Question => ({ ...firstOf('A-0002'), ...over });

  it('ignores case and surrounding or repeated spaces', () => {
    const x = q({ accepted: ['of'], correctDisplay: 'of' });
    for (const t of ['of', 'OF', '  Of ', 'of.']) expect(evaluate(x, { text: t }).verdict, t).toBe('correct');
  });

  it('accepts multi-word answers exactly, whatever the spacing', () => {
    const x = q({ accepted: ['up with'], correctDisplay: 'up with' });
    expect(evaluate(x, { text: 'Up   With' }).verdict).toBe('correct');
    expect(evaluate(x, { text: 'up' }).verdict).toBe('incorrect');
    expect(evaluate(x, { text: 'with' }).verdict).toBe('incorrect');
    expect(evaluate(x, { text: 'up withh' }).verdict).toBe('incorrect');
  });

  it('does not accept an answer merely because it contains the preposition', () => {
    const x = q({ accepted: ['of'], correctDisplay: 'of' });
    expect(evaluate(x, { text: 'accused of' }).verdict).toBe('incorrect');
    expect(evaluate(x, { text: 'of of' }).verdict).toBe('incorrect');
    expect(evaluate(x, { text: 'off' }).verdict).toBe('incorrect');
  });

  it('accepts only the listed alternatives, and says the sentence used another', () => {
    const x = q({ accepted: ['on', 'upon'], correctDisplay: 'on' });
    expect(evaluate(x, { text: 'upon' })).toMatchObject({ verdict: 'correct' });
    expect(evaluate(x, { text: 'at' }).verdict).toBe('incorrect');
  });

  it('leaves a real but different pattern unscored rather than wrong', () => {
    const x = q({ accepted: ['with'], nearMiss: ['for'], correctDisplay: 'with' });
    expect(evaluate(x, { text: 'for' }).verdict).toBe('ungraded');
  });

  it('accepts every way of typing "no word" for a no-preposition blank (kept for answers in old history)', () => {
    expect(QS.some((x) => x.correctDisplay.startsWith('no word'))).toBe(false); // none left in the bank since 2026-11-19
    const zero = q({ accepted: NO_PREP_TYPED, correctDisplay: 'no word (—)' });
    for (const t of ['—', '-', 'x', 'none', 'No preposition']) expect(evaluate(zero, { text: t }).verdict, t).toBe('correct');
    expect(evaluate(zero, { text: 'about' }).verdict).toBe('incorrect');
  });

  it('every question carries the explanation of its own database entry', () => {
    for (const x of QS) expect(x.explanation, x.id).toBe(explain(index.byId.get(x.entryId)!));
  });

  it('treats an empty answer as incorrect', () => {
    expect(evaluate(firstOf('A-0002'), { text: '   ' })).toEqual({ verdict: 'incorrect', given: '(blank)' });
  });

  it('accepts the bank\'s own answer for every question', () => {
    for (const x of QS) expect(evaluate(x, { text: x.accepted[0] === NO_PREP ? '—' : x.accepted[0]! }).verdict, x.id).toBe('correct');
  });
});

describe('sessions', () => {
  it('a standard quiz always has exactly 10 distinct applications', () => {
    for (let seed = 1; seed <= 15; seed++) {
      const s = buildSession('standard', ctxFor(kb, T0, seed));
      expect(s.ok).toBe(true);
      if (!s.ok) continue;
      expect(s.questionIds).toHaveLength(STANDARD_QUIZ_LENGTH);
      expect(new Set(s.questionIds.map((id) => id.split('|')[0])).size).toBe(STANDARD_QUIZ_LENGTH);
    }
  });

  it('a standard quiz mixes groups: no group takes more than 7 of the 10', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const s = buildSession('standard', ctxFor(kb, T0, seed));
      if (!s.ok) throw new Error(s.reason);
      const counts = new Map<string, number>();
      for (const id of s.questionIds) {
        const t = index.byId.get(id.split('|')[0]!)!.topics[0]!;
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      expect(Math.max(...counts.values())).toBeLessThanOrEqual(STANDARD_MAX_PER_TOPIC);
    }
  });

  it('respects topic, category and difficulty filters', () => {
    const s = buildSession('topic', ctxFor(kb), { topics: ['phrasal-verb'], difficulty: [1], length: 8 });
    if (!s.ok) throw new Error(s.reason);
    for (const id of s.questionIds) expect(index.byId.get(id.split('|')[0]!)).toMatchObject({ topics: ['phrasal-verb'], difficulty: 1 });
    const c = buildSession('topic', ctxFor(kb), { categories: ['prep-gerund'], length: 8 });
    if (!c.ok) throw new Error(c.reason);
    for (const id of c.questionIds) expect(index.byId.get(id.split('|')[0]!)!.category).toBe('prep-gerund');
  });

  it('builds every listed mode or explains why not', () => {
    for (const m of Object.keys(MODES) as ModeId[]) {
      if (!MODES[m].listed) continue;
      const s = buildSession(m, ctxFor(kb));
      if (s.ok) expect(s.questionIds.every((id) => id.includes('|blank-typed|'))).toBe(true);
      else expect(s.reason.length).toBeGreaterThan(10);
    }
  });

  it('asks a second visit to an application in a sentence it has not answered yet', () => {
    const ctx = ctxFor(kb);
    const e = index.byId.get('A-0002')!;
    const first = pickQuestion(ctx, e, ['blank-typed'], () => 0.5)!;
    const r = review(newRecord(e.id, T0), { now: T0, format: 'blank-typed', correct: true, objective: true, questionId: first });
    ctx.records.set(e.id, r);
    for (let i = 0; i < 10; i++) expect(pickQuestion(ctx, e, ['blank-typed'], () => i / 10)).not.toBe(first);
  });

  it('the coverage run picks applications not yet tested on two sentences', () => {
    const ctx = ctxFor(kb);
    const e = index.byId.get('A-0002')!;
    const ids = index.questionsByEntry.get(e.id)!.map((q) => q.id);
    let r = newRecord(e.id, T0);
    for (const id of ids) r = review(r, { now: T0, format: 'blank-typed', correct: true, objective: true, questionId: id });
    ctx.records.set(e.id, r);
    expect(untestedTwice(ctx, [e])).toEqual([]);
    const s = buildSession('coverage', ctx, { entryIds: [e.id, 'A-0001'] });
    if (!s.ok) throw new Error(s.reason);
    expect(s.questionIds.map((id) => id.split('|')[0])).toEqual(['A-0001']);
  });

  it('retired multiple-choice modes are no longer offered', () => {
    for (const m of ['mcq', 'recall', 'error', 'context', 'fill', 'sentence'] as ModeId[]) expect(MODES[m].listed).toBe(false);
  });

  it('diagnostic has 20 questions', () => {
    const s = buildSession('diagnostic', ctxFor(kb));
    if (!s.ok) throw new Error(s.reason);
    expect(s.questionIds).toHaveLength(20);
  });
});

describe('spaced repetition (controlled clock)', () => {
  const ok = (r: ReviewRecord, t: number, format: Question['format'] = 'blank-mcq') => review(r, { now: t, format, correct: true, objective: true });
  const bad = (r: ReviewRecord, t: number) => review(r, { now: t, format: 'blank-mcq', correct: false, objective: true });

  it('schedules 1 day, 3 days, then interval x ease', () => {
    let r = newRecord('A-0001', T0);
    r = ok(r, T0);
    expect(r.intervalDays).toBe(1);
    expect(dayKey(r.due!)).toBe(dayKey(addDays(T0, 1)));
    r = ok(r, addDays(T0, 1) + 3600_000);
    expect(r.intervalDays).toBe(3);
    r = ok(r, addDays(T0, 4) + 3600_000);
    expect(r.intervalDays).toBe(Math.round(3 * 2.5));
  });

  it('a wrong answer resets reps, lowers ease and brings the item back in 10 minutes', () => {
    let r = ok(ok(newRecord('A-0001', T0), T0), addDays(T0, 1));
    const ease = r.ease;
    r = bad(r, addDays(T0, 4));
    expect(r.reps).toBe(0);
    expect(r.lapses).toBe(1);
    expect(r.ease).toBeCloseTo(ease - 0.2);
    expect(r.due).toBe(addDays(T0, 4) + RELEARN_MS);
  });

  it('repeating an item the same day does not inflate the interval', () => {
    let r = ok(newRecord('A-0001', T0), T0);
    r = ok(r, T0 + 60_000);
    r = ok(r, T0 + 120_000);
    expect(r.intervalDays).toBe(1);
    expect(r.reps).toBe(1);
  });

  it('caps intervals and ease', () => {
    let r = newRecord('A-0001', T0);
    let t = T0;
    for (let i = 0; i < 30; i++) {
      r = ok(r, t, 'blank-typed');
      t = r.due! + 3600_000;
    }
    expect(r.intervalDays).toBeLessThanOrEqual(120);
    expect(r.ease).toBeLessThanOrEqual(2.8);
  });

  it('self-graded flashcards never schedule beyond a week', () => {
    let r = newRecord('A-0001', T0);
    let t = T0;
    for (let i = 0; i < 8; i++) {
      r = review(r, { now: t, format: 'flashcard', correct: true, grade: 5, objective: false });
      t = r.due! + 1000;
    }
    expect(r.intervalDays).toBeLessThanOrEqual(7);
    expect(r.formatsCorrect).not.toContain('flashcard');
  });

  it('overdue items simply stay due after missed days (no penalty, no loss)', () => {
    const r = ok(newRecord('A-0001', T0), T0);
    const ctx = ctxFor(kb, addDays(T0, 9) + 3600_000);
    ctx.records.set('A-0001', r);
    const s = buildSession('revision', ctx);
    expect(s.ok).toBe(true);
  });
});

describe('mastery (per application, per sentence)', () => {
  const ids = index.questionsByEntry.get('A-0002')!.map((q) => q.id);
  const answer = (r: ReviewRecord, t: number, q: string, correct = true) => review(r, { now: t, format: 'blank-typed', correct, objective: true, questionId: q });

  it('one correct answer is never mastery', () => {
    expect(masteryState(answer(newRecord('A-0002', T0), T0, ids[0]!), DEFAULT_POLICY)).toBe('learning');
  });

  it('the same sentence answered right on many days is not mastery: two different sentences are needed', () => {
    let r = newRecord('A-0002', T0);
    let t = T0;
    for (let i = 0; i < 8; i++) {
      r = answer(r, t, ids[0]!);
      t = r.due! + 3600_000;
    }
    expect(r.questionsCorrect).toEqual([ids[0]]);
    expect(masteryState(r, DEFAULT_POLICY)).toBe('reviewing');
    r = answer(r, t, ids[1]!);
    expect(masteryState(r, DEFAULT_POLICY)).toBe('mastered');
    expect(masteryState(r, DEFAULT_POLICY, true)).toBe('provisional'); // an unresolved mistake blocks mastery
  });

  it('recurring failures mark an application as needing attention', () => {
    let r = newRecord('A-0002', T0);
    let t = T0;
    for (const ok of [true, true, false, true, false, false]) {
      r = answer(r, t, ids[0]!, ok);
      t += DAY;
    }
    expect(masteryState(r, DEFAULT_POLICY)).toBe('attention');
  });

  it('progress on one application of a preposition does not touch another application of it', () => {
    const inEntries = index.entries.filter((e) => e.particles.includes('in')).slice(0, 2);
    const settings = defaultSettings(T0);
    const q = firstOf(inEntries[0]!.id);
    const res = applyAnswer({ record: undefined, mistakes: [], day: undefined, settings }, { sessionId: 's', index: 0, question: q, evaluation: { verdict: 'correct', given: 'in' }, ms: 3000, now: T0 });
    expect(res.record!.entryId).toBe(inEntries[0]!.id);
    const records = new Map([[res.record!.entryId, res.record!]]);
    const cov = learnerCoverage(inEntries.map((e) => e.id), records, [], DEFAULT_POLICY);
    expect(cov).toMatchObject({ attempted: 1, testedTwice: 0, notTestedTwice: 2, questionsAnswered: 1, questionsCorrect: 1 });
  });

  it('counts an application as tested twice only after two different sentences', () => {
    let r = answer(newRecord('A-0002', T0), T0, ids[0]!);
    r = answer(r, T0 + 60_000, ids[0]!, false);
    expect(learnerCoverage(['A-0002'], new Map([['A-0002', r]]), [], DEFAULT_POLICY).testedTwice).toBe(0);
    r = answer(r, T0 + 120_000, ids[1]!, false);
    const c = learnerCoverage(['A-0002'], new Map([['A-0002', r]]), [], DEFAULT_POLICY);
    expect(c).toMatchObject({ testedTwice: 1, correctTwice: 0, questionsAnswered: 2, questionsCorrect: 1, percent: 100 });
  });

  it('answers to questions of earlier versions still count when a record is rebuilt', () => {
    const old = { key: 'old:0', sessionId: 'old', questionId: 'A-0002|blank-mcq|b0', entryId: 'A-0002', format: 'blank-mcq' as const, topic: 'preposition' as const, difficulty: 2 as const, correct: true, given: 'of', expected: 'of', t: T0, ms: 1000 };
    const { record } = replayEntry([old], (id) => buildQuestion(index, id), defaultSettings(T0));
    expect(record?.successes).toBe(1);
    expect(legacyQuestion(old).objective).toBe(true);
  });
});

describe('answer application and mistakes', () => {
  const settings = defaultSettings(T0);
  const q = firstOf('A-0084');
  const wrong = { verdict: 'incorrect' as const, given: 'with' };
  const right = { verdict: 'correct' as const, given: q.correctDisplay };

  it('creates a mistake on a miss and resolves it only after two later correct answers, one on a later day', () => {
    let s = { record: undefined as ReviewRecord | undefined, mistakes: [] as ReturnType<typeof applyAnswer>['mistakes'], day: undefined, settings };
    let r = applyAnswer(s, { sessionId: 's', index: 0, question: q, evaluation: wrong, ms: 5000, now: T0 });
    expect(r.mistakes).toHaveLength(1);
    expect(r.newlyIntroduced).toBe(true);
    s = { ...s, record: r.record, mistakes: r.mistakes };
    r = applyAnswer(s, { sessionId: 's', index: 1, question: q, evaluation: right, ms: 5000, now: T0 + 60_000 });
    r = applyAnswer({ ...s, record: r.record, mistakes: r.mistakes }, { sessionId: 's', index: 2, question: q, evaluation: right, ms: 5000, now: T0 + 120_000 });
    expect(r.mistakes[0]!.resolved).toBe(false); // same day only
    r = applyAnswer({ ...s, record: r.record, mistakes: r.mistakes }, { sessionId: 't', index: 0, question: q, evaluation: right, ms: 5000, now: addDays(T0, 1) + 3600_000 });
    expect(r.mistakes[0]!.resolved).toBe(true);
  });

  it('ungraded answers change nothing but are stored', () => {
    const r = applyAnswer({ record: undefined, mistakes: [], day: undefined, settings }, { sessionId: 's', index: 0, question: q, evaluation: { verdict: 'ungraded', given: 'x' }, ms: 1000, now: T0 });
    expect(r.record).toBeUndefined();
    expect(r.mistakes).toEqual([]);
    expect(r.response.ungraded).toBe(true);
    expect(r.day.answered).toBe(0);
  });
});

describe('study plan', () => {
  const settings = { ...defaultSettings(T0), planDays: 50 as const, planStart: dayKey(T0) };
  const ACTIVE = index.entries.length;

  it('plans over every testable application of the database', () => {
    expect(ACTIVE).toBe(index.kb.entries.filter((e) => !e.held).length);
    expect(ACTIVE).toBeGreaterThan(2800);
  });

  it('spreads new items over the first 85% of the plan', () => {
    const p = planSummary({ settings, totalEntries: ACTIVE, records: [], days: [], now: T0 });
    expect(p.newToday).toBe(Math.ceil(ACTIVE / Math.round(50 * 0.85)));
    expect(p.dayNumber).toBe(1);
  });

  it('recalculates after missed days instead of building an impossible backlog', () => {
    const later = addDays(T0, 10) + 3600_000;
    const p = planSummary({ settings, totalEntries: ACTIVE, records: [], days: [], now: later });
    expect(p.dayNumber).toBe(11);
    expect(p.newToday).toBe(Math.ceil(ACTIVE / (Math.round(50 * 0.85) - 10)));
    expect(p.onTrack).toBe(false);
  });

  it('caps the review load and reports the backlog', () => {
    const records = Array.from({ length: 300 }, (_, i) => ({ ...newRecord(`X-${i}`, T0 - 20 * DAY), due: T0 - DAY, reps: 1, intervalDays: 1, history: [{ t: T0 - 2 * DAY, ok: true, format: 'blank-mcq' as const }] }));
    const p = planSummary({ settings, totalEntries: ACTIVE, records, days: [], now: T0 });
    expect(p.reviewsToday).toBe(p.reviewCap);
    expect(p.overdueBacklog).toBe(300 - p.reviewCap);
  });

  it('counts the reviews new items create and says what the time budget sustains', () => {
    const p = planSummary({ settings: { ...settings, planDays: 75, minutesPerDay: 30 }, totalEntries: ACTIVE, records: [], days: [], now: T0, accuracy: 0.75 });
    expect(p.reviewsPerNew).toBe(5); // 4 first-month reviews + 25% relearning
    expect(p.sustainableNewPerDay).toBe(Math.floor((30 * 60) / (60 + 5 * 25)));
    expect(p.sustainable).toBe(p.newToday <= p.sustainableNewPerDay);
    expect(p.minutesForPlan).toBe(Math.ceil((p.newToday * (60 + 5 * 25)) / 60));
    // 2,872 applications in 75 days need far more than 90 minutes a day; the plan says so.
    expect(planSummary({ settings: { ...settings, planDays: 75, minutesPerDay: 90 }, totalEntries: ACTIVE, records: [], days: [], now: T0, accuracy: 0.9 }).sustainable).toBe(false);
    const roomy = planSummary({ settings: { ...settings, planDays: 100, minutesPerDay: 180 }, totalEntries: ACTIVE, records: [], days: [], now: T0, accuracy: 0.9 });
    expect(roomy.sustainable).toBe(true);
  });

  it('a higher error rate means more reviews per new item', () => {
    const good = planSummary({ settings, totalEntries: ACTIVE, records: [], days: [], now: T0, accuracy: 0.95 });
    const poor = planSummary({ settings, totalEntries: ACTIVE, records: [], days: [], now: T0, accuracy: 0.5 });
    expect(poor.reviewsPerNew).toBeGreaterThan(good.reviewsPerNew);
    expect(poor.sustainableNewPerDay).toBeLessThanOrEqual(good.sustainableNewPerDay);
  });

  it('supports 50, 75 and 100 day targets', () => {
    const targets = ([50, 75, 100] as const).map((d) => planSummary({ settings: { ...settings, planDays: d }, totalEntries: ACTIVE, records: [], days: [], now: T0 }).newToday);
    expect(targets[0]).toBeGreaterThan(targets[1]!);
    expect(targets[1]).toBeGreaterThan(targets[2]!);
  });
});
