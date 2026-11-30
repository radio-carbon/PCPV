// Every statistic here is computed from persisted responses and review records.
import type { DayRecord, MasteryState, MistakeRecord, ResponseRecord, ReviewRecord, Topic } from '../types.ts';
import { addDays, dayKey } from './srs.ts';
import { masteryState, type MasteryPolicy } from './mastery.ts';
import { isPrep } from '../lang.ts';
import { TOPICS, type KbIndex } from './kb.ts';
import { MIN_QUESTIONS } from './questions.ts';

export interface Rate {
  key: string;
  answered: number;
  correct: number;
  accuracy: number | null;
}

const rate = (key: string, rs: ResponseRecord[]): Rate => {
  const correct = rs.filter((r) => r.correct).length;
  return { key, answered: rs.length, correct, accuracy: rs.length ? correct / rs.length : null };
};

function groupBy<T>(xs: T[], f: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(f(x), [...(m.get(f(x)) ?? []), x]);
  return m;
}

/** Only graded answers count toward accuracy. */
export const graded = (rs: ResponseRecord[]) => rs.filter((r) => r.format !== 'flashcard' && !r.ungraded);

export function accuracyByDay(responses: ResponseRecord[], now: number, days = 30): Rate[] {
  const g = groupBy(graded(responses), (r) => dayKey(r.t));
  return Array.from({ length: days }, (_, i) => {
    const k = dayKey(addDays(now, i - days + 1));
    return rate(k, g.get(k) ?? []);
  });
}

export const accuracyByTopic = (rs: ResponseRecord[]): Rate[] => TOPICS.map((t: Topic) => rate(t, graded(rs).filter((r) => r.topic === t)));

export const accuracyByDifficulty = (rs: ResponseRecord[]): Rate[] => [1, 2, 3].map((d) => rate(String(d), graded(rs).filter((r) => r.difficulty === d)));

export const accuracyByFormat = (rs: ResponseRecord[]): Rate[] => [...groupBy(graded(rs), (r) => r.format).entries()].map(([k, v]) => rate(k, v)).sort((a, b) => b.answered - a.answered);

export function masteryDistribution(entryIds: string[], records: Map<string, ReviewRecord>, mistakes: MistakeRecord[], policy: MasteryPolicy): Record<MasteryState, number> {
  const unresolved = new Set(mistakes.filter((m) => !m.resolved).map((m) => m.entryId));
  const out: Record<MasteryState, number> = { new: 0, learning: 0, reviewing: 0, provisional: 0, mastered: 0, attention: 0 };
  for (const id of entryIds) out[masteryState(records.get(id), policy, unresolved.has(id))]++;
  return out;
}

/** Consecutive days with at least one answer, ending today (or yesterday if today is still empty). */
export function streak(days: DayRecord[], now: number): number {
  const active = new Set(days.filter((d) => d.answered > 0).map((d) => d.day));
  let t = now;
  if (!active.has(dayKey(t))) t = addDays(now, -1);
  let n = 0;
  while (active.has(dayKey(t))) {
    n++;
    t = addDays(t, -1);
  }
  return n;
}

export function consistency(days: DayRecord[], now: number, window = 14): number {
  const active = new Set(days.filter((d) => d.answered > 0).map((d) => d.day));
  let n = 0;
  for (let i = 0; i < window; i++) if (active.has(dayKey(addDays(now, -i)))) n++;
  return n / window;
}

/** Most frequent "wrote X where Y was needed" preposition swaps. */
export function errorPatterns(rs: ResponseRecord[], limit = 8): { given: string; expected: string; count: number }[] {
  const m = new Map<string, number>();
  for (const r of rs) {
    if (r.correct || r.ungraded) continue;
    const g = r.given.trim().toLowerCase();
    const e = r.expected.trim().toLowerCase();
    if (!isPrep(g) || !isPrep(e) || g === e) continue;
    m.set(`${g}→${e}`, (m.get(`${g}→${e}`) ?? 0) + 1);
  }
  return [...m.entries()]
    .map(([k, count]) => {
      const [given, expected] = k.split('→') as [string, string];
      return { given, expected, count };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

/** Accuracy over the last 7 days compared with the 7 days before. */
export function trend(rs: ResponseRecord[], now: number): { recent: Rate; previous: Rate; delta: number | null } {
  const g = graded(rs);
  const a = addDays(now, -6);
  const b = addDays(now, -13);
  const recent = rate('recent', g.filter((r) => r.t >= a));
  const previous = rate('previous', g.filter((r) => r.t >= b && r.t < a));
  const delta = recent.accuracy !== null && previous.accuracy !== null && recent.answered >= 10 && previous.answered >= 10 ? recent.accuracy - previous.accuracy : null;
  return { recent, previous, delta };
}

/** Question-bank coverage: a property of the database and the bank, not of the learner. */
export interface BankCoverage {
  applications: number;
  /** Applications with at least two distinct verified questions. */
  covered: number;
  percent: number;
  questions: number;
  /** Applications with fewer than two questions, listed so they are never hidden. */
  incomplete: { id: string; term: string; questions: number }[];
}

export function bankCoverage(index: KbIndex): BankCoverage {
  const incomplete: BankCoverage['incomplete'] = [];
  for (const e of index.entries) {
    const n = index.questionsByEntry.get(e.id)?.length ?? 0;
    if (n < MIN_QUESTIONS) incomplete.push({ id: e.id, term: e.term, questions: n });
  }
  const applications = index.entries.length;
  const covered = applications - incomplete.length;
  return { applications, covered, percent: applications ? (covered / applications) * 100 : 0, questions: index.kb.questions.length, incomplete };
}

/** The learner's progress through the bank, application by application. */
export interface LearnerCoverage {
  applications: number;
  /** Applications answered at least once. */
  attempted: number;
  /** Applications answered on two or more different sentences. */
  testedTwice: number;
  /** Applications answered correctly on two or more different sentences. */
  correctTwice: number;
  notTestedTwice: number;
  mastered: number;
  /** Needs attention, or carrying an unresolved mistake. */
  needRevision: number;
  /** Distinct bank questions answered / answered correctly. */
  questionsAnswered: number;
  questionsCorrect: number;
  /** testedTwice / applications, as a percentage. */
  percent: number;
}

export function learnerCoverage(entryIds: string[], records: Map<string, ReviewRecord>, mistakes: MistakeRecord[], policy: MasteryPolicy): LearnerCoverage {
  const unresolved = new Set(mistakes.filter((m) => !m.resolved).map((m) => m.entryId));
  const out: LearnerCoverage = { applications: entryIds.length, attempted: 0, testedTwice: 0, correctTwice: 0, notTestedTwice: 0, mastered: 0, needRevision: 0, questionsAnswered: 0, questionsCorrect: 0, percent: 0 };
  for (const id of entryIds) {
    const r = records.get(id);
    const seen = r?.questionsSeen?.length ?? 0;
    const right = r?.questionsCorrect?.length ?? 0;
    if (r && r.history.length) out.attempted++;
    if (seen >= MIN_QUESTIONS) out.testedTwice++;
    if (right >= MIN_QUESTIONS) out.correctTwice++;
    out.questionsAnswered += seen;
    out.questionsCorrect += right;
    const state = masteryState(r, policy, unresolved.has(id));
    if (state === 'mastered') out.mastered++;
    if (state === 'attention' || unresolved.has(id)) out.needRevision++;
  }
  out.notTestedTwice = out.applications - out.testedTwice;
  out.percent = out.applications ? (out.testedTwice / out.applications) * 100 : 0;
  return out;
}
