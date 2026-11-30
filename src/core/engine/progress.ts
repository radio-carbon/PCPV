// Pure state transitions for one answered question. The store applies the result in a
// single IndexedDB transaction, so an answer is either fully recorded or not at all.
import type { DayRecord, MistakeRecord, Question, ResponseRecord, ReviewRecord, Settings } from '../types.ts';
import type { Evaluation } from './evaluate.ts';
import { dayKey, newRecord, review } from './srs.ts';
import { masteryState, policyFrom } from './mastery.ts';

export const MAX_COUNTED_MS = 3 * 60_000;
/** A mistake is resolved after this many correct answers on the entry, one on a later day. */
export const RESOLVE_AFTER = 2;

export interface AnswerInput {
  sessionId: string;
  index: number;
  question: Question;
  evaluation: Evaluation;
  /** Flashcard self-grade (1/3/4/5). */
  grade?: number;
  ms: number;
  now: number;
}

export interface AnswerState {
  record: ReviewRecord | undefined;
  mistakes: MistakeRecord[]; // all mistakes on this entry
  day: DayRecord | undefined;
  settings: Settings;
}

export interface AnswerResult {
  response: ResponseRecord;
  record: ReviewRecord | undefined;
  mistakes: MistakeRecord[];
  day: DayRecord;
  newlyIntroduced: boolean;
}

export function applyAnswer(state: AnswerState, a: AnswerInput): AnswerResult {
  const { question: q, evaluation: ev, now } = a;
  const today = dayKey(now);
  const ungraded = ev.verdict === 'ungraded';
  const correct = q.format === 'flashcard' ? (a.grade ?? 1) >= 3 : ev.verdict === 'correct';
  const response: ResponseRecord = {
    key: `${a.sessionId}:${a.index}`,
    sessionId: a.sessionId,
    questionId: q.id,
    entryId: q.entryId,
    format: q.format,
    topic: q.topic,
    difficulty: q.difficulty,
    correct: ungraded ? false : correct,
    grade: a.grade,
    ungraded: ungraded || undefined,
    given: ev.given,
    expected: q.correctDisplay,
    t: now,
    ms: a.ms,
  };
  const day: DayRecord = { ...(state.day ?? { day: today, answered: 0, correct: 0, newLearned: 0, minutes: 0 }) };
  day.minutes = Math.round((day.minutes + Math.min(a.ms, MAX_COUNTED_MS) / 60_000) * 100) / 100;
  if (ungraded) return { response, record: state.record, mistakes: state.mistakes, day, newlyIntroduced: false };

  const newlyIntroduced = !state.record;
  const base = state.record ?? newRecord(q.entryId, now);
  const record = review(base, { now, format: q.format, correct, grade: a.grade, objective: q.objective, questionId: q.id });

  let mistakes = state.mistakes.map((m) => ({ ...m }));
  if (q.objective) {
    if (!correct) {
      const existing = mistakes.find((m) => m.id === q.id);
      if (existing) {
        Object.assign(existing, { lastMissed: now, misses: existing.misses + 1, given: ev.given, correctSince: 0, laterDayCorrect: false, resolved: false, resolvedAt: null });
      } else {
        mistakes.push({
          id: q.id,
          entryId: q.entryId,
          questionId: q.id,
          prompt: q.prompt,
          given: ev.given,
          expected: q.correctDisplay,
          explanation: q.explanation,
          firstMissed: now,
          lastMissed: now,
          misses: 1,
          correctSince: 0,
          laterDayCorrect: false,
          resolved: false,
          resolvedAt: null,
        });
      }
      // Another miss on the entry resets progress on its other open mistakes too.
      for (const m of mistakes) if (!m.resolved && m.id !== q.id) Object.assign(m, { correctSince: 0, laterDayCorrect: false });
    } else {
      mistakes = mistakes.map((m) => {
        if (m.resolved) return m;
        const correctSince = m.correctSince + 1;
        const laterDayCorrect = m.laterDayCorrect || dayKey(m.lastMissed) !== today;
        const resolved = correctSince >= RESOLVE_AFTER && laterDayCorrect;
        return { ...m, correctSince, laterDayCorrect, resolved, resolvedAt: resolved ? now : null };
      });
    }
  }
  const unresolved = mistakes.some((m) => !m.resolved);
  record.state = masteryState(record, policyFrom(state.settings), unresolved);

  day.answered++;
  if (correct) day.correct++;
  if (newlyIntroduced) day.newLearned++;
  return { response, record, mistakes, day, newlyIntroduced };
}

/** The parts of a question that applyAnswer needs, recovered from a stored response. */
export function legacyQuestion(r: ResponseRecord): Question {
  return {
    id: r.questionId, entryId: r.entryId, workbookId: '', format: r.format, category: 'verb-prep', categoryLabel: '', construction: '', target: r.expected,
    instruction: '', prompt: '', accepted: [r.expected], correctDisplay: r.expected, explanation: '', application: '', difficulty: r.difficulty,
    topic: r.topic === 'usage' ? 'preposition' : r.topic, origin: 'database-example-1', status: 'verified', objective: r.format !== 'flashcard',
  };
}

/** Rebuilds an entry's record and mistakes from its stored responses (oldest first). */
export function replayEntry(responses: ResponseRecord[], rebuild: (questionId: string) => Question | null, settings: Settings): { record: ReviewRecord | undefined; mistakes: MistakeRecord[] } {
  let record: ReviewRecord | undefined;
  let mistakes: MistakeRecord[] = [];
  for (const r of [...responses].sort((a, b) => a.t - b.t)) {
    if (r.ungraded || r.voided) continue;
    // Answers to questions of earlier versions (multiple choice, flashcards) can no longer be
    // rebuilt; they still count, replayed from what the response itself recorded.
    const question = rebuild(r.questionId) ?? legacyQuestion(r);
    const verdict = r.correct ? 'correct' : 'incorrect';
    const res = applyAnswer({ record, mistakes, day: undefined, settings }, { sessionId: r.sessionId, index: 0, question, evaluation: { verdict, given: r.given }, grade: r.grade, ms: r.ms, now: r.t });
    record = res.record;
    mistakes = res.mistakes;
  }
  return { record, mistakes };
}
