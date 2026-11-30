// Spaced repetition: a modified SM-2 scheduler.
//
// - Quality: wrong = 1; correct MCQ = 4; correct typed/production = 5;
//   flashcard self-grades map to 1/3/4/5 (Again/Hard/Good/Easy). Since the PSF question
//   bank every question is typed, so only 1 and 5 occur for new answers.
// - Failure (q < 3): reps reset to 0, lapse counted, ease -0.2 (floor 1.3), the item is
//   due again in 10 minutes (same or next session).
// - Success: interval 1 day, then 3 days, then previous interval x ease (cap 120 days);
//   ease updated with the SM-2 formula, clamped to [1.3, 2.8].
// - Only the first success on a given local day can lengthen the interval, so repeating
//   an item several times in one sitting cannot inflate its schedule.
// - Dates are local calendar days; an item due "on day D" is due from local midnight.
import type { QuestionFormat, ReviewRecord } from '../types.ts';

export const DAY = 86_400_000;
export const RELEARN_MS = 10 * 60_000;
export const MAX_INTERVAL = 120;
export const MIN_EASE = 1.3;
export const MAX_EASE = 2.8;
export const START_EASE = 2.5;

export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Adds whole calendar days (DST-safe). */
export function addDays(t: number, days: number): number {
  const d = new Date(startOfDay(t));
  d.setDate(d.getDate() + days);
  return d.getTime();
}

export function newRecord(entryId: string, now: number): ReviewRecord {
  return {
    entryId,
    reps: 0,
    successes: 0,
    failures: 0,
    lapses: 0,
    ease: START_EASE,
    intervalDays: 0,
    lastReviewed: null,
    due: null,
    history: [],
    formatsCorrect: [],
    questionsSeen: [],
    questionsCorrect: [],
    successDays: [],
    firstSeen: now,
    state: 'new',
  };
}

export function qualityFor(format: QuestionFormat, correct: boolean, grade?: number): number {
  if (format === 'flashcard' && grade !== undefined) return grade;
  if (!correct) return 1;
  return format === 'blank-typed' ? 5 : 4;
}

const PRODUCTION: QuestionFormat[] = ['blank-typed'];

export function review(prev: ReviewRecord, p: { now: number; format: QuestionFormat; correct: boolean; grade?: number; objective: boolean; questionId?: string }): ReviewRecord {
  const r: ReviewRecord = { ...prev, history: [...prev.history], formatsCorrect: [...prev.formatsCorrect], successDays: [...prev.successDays], questionsSeen: [...(prev.questionsSeen ?? [])], questionsCorrect: [...(prev.questionsCorrect ?? [])] };
  const q = qualityFor(p.format, p.correct, p.grade);
  const today = dayKey(p.now);
  const sameDayAgain = prev.lastReviewed !== null && dayKey(prev.lastReviewed) === today && prev.history.at(-1)?.ok === true;
  const ok = q >= 3;

  r.history.push({ t: p.now, ok, format: p.format, ...(p.questionId ? { q: p.questionId } : {}) });
  if (p.questionId && p.objective && !r.questionsSeen!.includes(p.questionId)) r.questionsSeen!.push(p.questionId);
  if (r.history.length > 10) r.history.splice(0, r.history.length - 10);
  r.lastReviewed = p.now;

  if (!ok) {
    if (prev.reps > 0 || prev.intervalDays > 0) r.lapses++;
    r.failures++;
    r.reps = 0;
    r.intervalDays = 0;
    r.ease = Math.max(MIN_EASE, prev.ease - 0.2);
    r.due = p.now + RELEARN_MS;
    return r;
  }

  r.successes++;
  if (p.objective) {
    if (!r.formatsCorrect.includes(p.format)) r.formatsCorrect.push(p.format);
    if (p.questionId && !r.questionsCorrect!.includes(p.questionId)) r.questionsCorrect!.push(p.questionId);
    if (!r.successDays.includes(today)) r.successDays.push(today);
  }
  if (sameDayAgain) return r; // already scheduled forward today

  r.reps = prev.reps + 1;
  const bonus = PRODUCTION.includes(p.format) ? 1.15 : 1;
  if (r.reps === 1) r.intervalDays = 1;
  else if (r.reps === 2) r.intervalDays = 3;
  else r.intervalDays = Math.min(MAX_INTERVAL, Math.max(prev.intervalDays + 1, Math.round(prev.intervalDays * prev.ease * bonus)));
  // Self-graded recall can never schedule beyond a week on its own.
  if (!p.objective) r.intervalDays = Math.min(r.intervalDays, 7);
  r.ease = Math.min(MAX_EASE, Math.max(MIN_EASE, prev.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))));
  r.due = addDays(p.now, r.intervalDays);
  return r;
}

export const isDue = (r: ReviewRecord, now: number) => r.due !== null && r.due <= now;

/** Scheduling works in calendar days: anything due before tomorrow counts as due today. */
export const endOfDay = (t: number) => addDays(t, 1) - 1;
export const isDueToday = (r: ReviewRecord, now: number) => isDue(r, endOfDay(now));

/** How overdue an item is relative to its interval (higher = more urgent). */
export function overdueRatio(r: ReviewRecord, now: number): number {
  if (r.due === null) return 0;
  const late = (now - r.due) / DAY;
  return late / Math.max(1, r.intervalDays);
}
