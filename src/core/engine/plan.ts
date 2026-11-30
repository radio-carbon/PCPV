// Study plan: turns a 50/75/100-day target into today's numbers.
//
// - New items are spread over the first 85% of the plan; the last 15% is consolidation.
// - The daily new target is recalculated every day from what is actually left, so a
//   missed day raises tomorrow's target slightly instead of piling up a backlog.
// - Reviews due today are capped (REVIEW_CAP) so an overdue pile is worked off over
//   several days, most-overdue first.
// - Time estimates: ~60 s per new item (study card + check), ~25 s per review.
// - Review load: every new item comes back about REVIEWS_PER_NEW times in its first month
//   (days 1, 4, ~11, ~29 under the scheduler), plus a relearning step per expected miss. The
//   plan uses this to say how many new items a day the time budget can actually sustain,
//   instead of dividing the entries by the days and ignoring the reviews they create.
import type { DayRecord, ReviewRecord, Settings } from '../types.ts';
import { addDays, dayKey, DAY, isDueToday, startOfDay } from './srs.ts';

export const NEW_ITEM_SECONDS = 60;
export const REVIEW_SECONDS = 25;
export const CONSOLIDATION_SHARE = 0.15;
export const REVIEWS_PER_NEW = 4;
/** Assumed accuracy before there is enough evidence (diagnostic or 20+ recent answers). */
export const DEFAULT_ACCURACY = 0.75;
export const PLAN_LENGTHS = [50, 75, 100] as const;

export interface PlanInput {
  settings: Settings;
  totalEntries: number;
  records: ReviewRecord[];
  days: DayRecord[];
  now: number;
  /** Recent graded accuracy (0-1), or null when there is too little evidence. */
  accuracy?: number | null;
  /** Entries currently mastered (shown alongside "introduced"). */
  mastered?: number;
}

export interface Checkpoint {
  week: number;
  day: string;
  targetIntroduced: number;
  status: 'done' | 'missed' | 'today' | 'upcoming';
}

export interface PlanSummary {
  planDays: number;
  dayNumber: number;
  daysLeft: number;
  newDaysLeft: number;
  introduced: number;
  remainingNew: number;
  newToday: number;
  newDoneToday: number;
  /** New items that fit the time budget today (may be below newToday). */
  newTodayFits: number;
  dueToday: number;
  reviewsToday: number;
  reviewCap: number;
  overdueBacklog: number;
  minutesNeeded: number;
  overBudget: boolean;
  dueNext7: number[];
  expectedIntroducedByToday: number;
  onTrack: boolean;
  /** Days with study activity in the last 14 days. */
  recentPace: number;
  forecastFinish: string | null;
  checkpoints: Checkpoint[];
  milestones: { label: string; target: number; reached: boolean }[];
  mastered: number;
  /** Expected reviews each new item creates in its first month at the learner's accuracy. */
  reviewsPerNew: number;
  /** Daily minutes once the reviews created by today's new-item pace have built up. */
  steadyMinutes: number;
  /** New items per day the minutes budget can sustain, reviews included. */
  sustainableNewPerDay: number;
  sustainable: boolean;
  /** Shortest plan length (50/75/100) whose remaining new items fit the budget, if any. */
  fittingPlanDays: number | null;
  /** Minutes per day the current plan length needs at the steady review load. */
  minutesForPlan: number;
}

export function planSummary({ settings, totalEntries, records, days, now, accuracy: accuracy_, mastered: mastered_ }: PlanInput): PlanSummary {
  const start = startOfDay(new Date(`${settings.planStart}T00:00:00`).getTime());
  const today = startOfDay(now);
  const planDays = settings.planDays;
  const dayNumber = Math.max(1, Math.round((today - start) / DAY) + 1);
  const daysLeft = Math.max(1, planDays - dayNumber + 1);
  const newPhaseDays = Math.max(1, Math.round(planDays * (1 - CONSOLIDATION_SHARE)));
  const newDaysLeft = Math.max(1, newPhaseDays - dayNumber + 1);

  const introduced = records.length;
  const todayKey = dayKey(now);
  const introducedToday = records.filter((r) => dayKey(r.firstSeen) === todayKey).length;
  const remainingNew = Math.max(0, totalEntries - introduced);
  // Target computed from the start of today, so finishing items today does not move it.
  const remainingAtDayStart = remainingNew + introducedToday;
  const autoTarget = remainingAtDayStart === 0 ? 0 : Math.ceil(remainingAtDayStart / newDaysLeft);
  const newToday = settings.newPerDayOverride ?? autoTarget;
  const newDoneToday = introducedToday;

  const dueTodayList = records.filter((r) => isDueToday(r, now));
  const reviewCap = Math.max(40, newToday * 4);
  const reviewsToday = Math.min(dueTodayList.length, reviewCap);
  const overdueBacklog = Math.max(0, dueTodayList.length - reviewCap);

  const budget = settings.minutesPerDay * 60;
  const reviewSecs = reviewsToday * REVIEW_SECONDS;
  const newTodayFits = Math.max(0, Math.min(Math.max(0, newToday - newDoneToday), Math.floor(Math.max(0, budget - reviewSecs) / NEW_ITEM_SECONDS)));
  const minutesNeeded = Math.ceil((reviewSecs + Math.max(0, newToday - newDoneToday) * NEW_ITEM_SECONDS) / 60);

  const dueNext7 = Array.from({ length: 7 }, (_, i) => {
    const from = i === 0 ? -Infinity : addDays(now, i);
    const to = addDays(now, i + 1) - 1;
    return records.filter((r) => r.due !== null && r.due > from && r.due <= to).length;
  });

  // Judged against the end of yesterday, so today's unfinished target never counts as "behind".
  const expectedIntroducedByToday = Math.min(totalEntries, Math.round((totalEntries / newPhaseDays) * Math.min(dayNumber - 1, newPhaseDays)));
  const onTrack = introduced >= expectedIntroducedByToday * 0.9;

  // Forecast from actual pace over the last 14 days.
  const since = addDays(now, -13);
  const recent = days.filter((d) => new Date(`${d.day}T00:00:00`).getTime() >= since);
  const recentPace = recent.filter((d) => d.answered > 0).length;
  const newRecent = records.filter((r) => r.firstSeen >= since).length;
  const perDay = newRecent / 14;
  const forecastFinish = remainingNew === 0 ? todayKey : perDay > 0 ? dayKey(addDays(now, Math.ceil(remainingNew / perDay))) : null;

  const checkpoints: Checkpoint[] = [];
  for (let w = 1; w * 7 <= planDays; w++) {
    const day = addDays(start, w * 7 - 1);
    const target = Math.min(totalEntries, Math.round((totalEntries / newPhaseDays) * Math.min(w * 7, newPhaseDays)));
    const key = dayKey(day);
    const status: Checkpoint['status'] = key === todayKey ? 'today' : day > today ? 'upcoming' : records.filter((r) => r.firstSeen <= day + DAY).length >= target * 0.9 ? 'done' : 'missed';
    checkpoints.push({ week: w, day: key, targetIntroduced: target, status });
  }

  const milestones = [0.25, 0.5, 0.75, 1].map((f) => ({ label: `${Math.round(f * 100)}% introduced`, target: Math.round(totalEntries * f), reached: introduced >= Math.round(totalEntries * f) }));

  // Capacity: what a new item really costs once its reviews are counted.
  const accuracy = Math.min(0.98, Math.max(0.3, accuracy_ ?? DEFAULT_ACCURACY));
  const reviewsPerNew = Math.round(REVIEWS_PER_NEW * (1 + (1 - accuracy)) * 10) / 10;
  const secondsPerNew = NEW_ITEM_SECONDS + reviewsPerNew * REVIEW_SECONDS;
  const sustainableNewPerDay = Math.floor(budget / secondsPerNew);
  const steadyMinutes = Math.ceil((newToday * secondsPerNew) / 60);
  const neededPerDay = (days: number) => {
    const left = Math.max(1, Math.round(days * (1 - CONSOLIDATION_SHARE)) - dayNumber + 1);
    return remainingAtDayStart === 0 ? 0 : Math.ceil(remainingAtDayStart / left);
  };
  const fittingPlanDays = PLAN_LENGTHS.find((d) => neededPerDay(d) <= sustainableNewPerDay) ?? null;
  const minutesForPlan = Math.ceil((neededPerDay(planDays) * secondsPerNew) / 60);

  return {
    planDays,
    dayNumber,
    daysLeft,
    newDaysLeft,
    introduced,
    remainingNew,
    newToday,
    newDoneToday,
    newTodayFits,
    dueToday: dueTodayList.length,
    reviewsToday,
    reviewCap,
    overdueBacklog,
    minutesNeeded,
    overBudget: minutesNeeded > settings.minutesPerDay,
    dueNext7,
    expectedIntroducedByToday,
    onTrack,
    recentPace,
    forecastFinish,
    checkpoints,
    milestones,
    mastered: mastered_ ?? 0,
    reviewsPerNew,
    steadyMinutes,
    sustainableNewPerDay,
    sustainable: newToday <= sustainableNewPerDay,
    fittingPlanDays,
    minutesForPlan,
  };
}
