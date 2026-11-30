// Mastery states derived only from demonstrated performance.
//
// new          never answered
// learning     answered, fewer than 2 consecutive successful reviews
// reviewing    2+ consecutive successes; criteria for provisional mastery not yet met
// provisional  correct on >= minSessions different days, on >= minFormats different
//              sentences of the application (two by default), and the latest answer was correct
// mastered     provisional + current interval >= minIntervalDays + no unresolved mistake
// attention    recurring trouble: 2+ lapses with 2 failures in the last 3 answers,
//              or 3+ failures in the last 5 answers (overrides the other states)
import type { MasteryState, ReviewRecord, Settings } from '../types.ts';

export interface MasteryPolicy {
  minSessions: number;
  minFormats: number;
  minIntervalDays: number;
}

export const DEFAULT_POLICY: MasteryPolicy = { minSessions: 3, minFormats: 2, minIntervalDays: 21 };

export const policyFrom = (s: Pick<Settings, 'masteryMinSessions' | 'masteryMinFormats' | 'masteryMinIntervalDays'>): MasteryPolicy => ({
  minSessions: s.masteryMinSessions,
  minFormats: s.masteryMinFormats,
  minIntervalDays: s.masteryMinIntervalDays,
});

export function masteryState(r: ReviewRecord | undefined, policy: MasteryPolicy, hasUnresolvedMistake = false): MasteryState {
  if (!r || r.history.length === 0) return 'new';
  const last3 = r.history.slice(-3);
  const last5 = r.history.slice(-5);
  const fails3 = last3.filter((h) => !h.ok).length;
  const fails5 = last5.filter((h) => !h.ok).length;
  if ((r.lapses >= 2 && fails3 >= 2) || fails5 >= 3) return 'attention';
  const latestOk = r.history.at(-1)?.ok === true;
  // One application, several sentences: mastery needs the construction recalled in at least
  // `minFormats` different sentences (the setting keeps its old name for stored settings).
  const provisional = latestOk && r.successDays.length >= policy.minSessions && distinctCorrect(r) >= policy.minFormats;
  if (provisional && r.intervalDays >= policy.minIntervalDays && !hasUnresolvedMistake) return 'mastered';
  if (provisional) return 'provisional';
  if (r.reps >= 2) return 'reviewing';
  return 'learning';
}

/** Distinct bank questions of the application answered correctly. */
export const distinctCorrect = (r: ReviewRecord | undefined) => r?.questionsCorrect?.length ?? 0;
/** Distinct bank questions of the application answered at all (graded). */
export const distinctSeen = (r: ReviewRecord | undefined) => r?.questionsSeen?.length ?? 0;

export const MASTERY_LABEL: Record<MasteryState, string> = {
  new: 'New',
  learning: 'Learning',
  reviewing: 'Reviewing',
  provisional: 'Provisional mastery',
  mastered: 'Mastered',
  attention: 'Needs attention',
};

export const MASTERY_ORDER: MasteryState[] = ['new', 'learning', 'reviewing', 'provisional', 'mastered', 'attention'];
