// Builds the question list for every mode from the learner's records.
import type { CategoryId, Difficulty, Entry, MistakeRecord, ModeId, QuestionFormat, ReviewRecord, Settings, Topic } from '../types.ts';
import { hash, rng, shuffle } from '../lang.ts';
import { headKey, primaryTopic, type KbIndex } from './kb.ts';
import { buildQuestion, MIN_QUESTIONS, variantsFor } from './questions.ts';
import { DIAGNOSTIC_LENGTH, MODES, OBJECTIVE, STANDARD_QUIZ_LENGTH } from './modes.ts';
import { isDueToday, overdueRatio } from './srs.ts';
import { masteryState, policyFrom } from './mastery.ts';

export interface BuildContext {
  index: KbIndex;
  records: Map<string, ReviewRecord>;
  mistakes: MistakeRecord[];
  settings: Settings;
  now: number;
  seed: number;
  /** Per-topic accuracy from the diagnostic (0-1), used to order new items. */
  topicBaseline?: Partial<Record<Topic, number>>;
}

export interface ModeConfig {
  length?: number;
  topics?: Topic[];
  categories?: CategoryId[];
  difficulty?: Difficulty[];
  /** Case-insensitive text that must appear in the grammatical structure. */
  pattern?: string;
  /** Exam only: share of questions per topic (weights). */
  distribution?: Partial<Record<Topic, number>>;
  examPattern?: boolean;
  /** Restrict to these entries (e.g. "practise this" from the Explorer). */
  entryIds?: string[];
}

export type BuildResult = { ok: true; questionIds: string[] } | { ok: false; reason: string };

const RELEVANCE_RANK = { 'icse-exam-pattern': 0, 'high-frequency': 1, supplementary: 2 } as const;
export const STANDARD_MAX_PER_TOPIC = 7;

export function isEligible(e: Entry, settings: Settings): boolean {
  return settings.includeSupplementary || e.examRelevance !== 'supplementary';
}

function matchesFilters(e: Entry, c: ModeConfig): boolean {
  if (c.topics?.length && !e.topics.some((t) => c.topics!.includes(t))) return false;
  if (c.categories?.length && !c.categories.includes(e.category)) return false;
  if (c.difficulty?.length && !c.difficulty.includes(e.difficulty)) return false;
  if (c.pattern && !e.structure.toLowerCase().includes(c.pattern.toLowerCase()) && !e.term.toLowerCase().includes(c.pattern.toLowerCase())) return false;
  if (c.examPattern && e.examRelevance !== 'icse-exam-pattern') return false;
  if (c.entryIds && !c.entryIds.includes(e.id)) return false;
  return true;
}

/** Deterministic study order for new entries: easier, exam-relevant and weaker-topic items first. */
export function newOrder(ctx: BuildContext, entries: Entry[]): Entry[] {
  const weight = (e: Entry) => {
    const acc = ctx.topicBaseline?.[primaryTopic(e)] ?? 0.6;
    return e.difficulty + RELEVANCE_RANK[e.examRelevance] * 0.6 + acc * 1.2 + (hash(e.id) % 1000) / 1000;
  };
  return [...entries].sort((a, b) => weight(a) - weight(b));
}

function unresolvedByEntry(ctx: BuildContext): Map<string, MistakeRecord[]> {
  const m = new Map<string, MistakeRecord[]>();
  for (const x of ctx.mistakes) if (!x.resolved) m.set(x.entryId, [...(m.get(x.entryId) ?? []), x]);
  return m;
}

export function weakEntries(ctx: BuildContext, pool: Entry[]): Entry[] {
  const unresolved = unresolvedByEntry(ctx);
  const policy = policyFrom(ctx.settings);
  const scored = pool
    .map((e) => {
      const r = ctx.records.get(e.id);
      const attempts = r ? r.successes + r.failures : 0;
      const state = masteryState(r, policy, unresolved.has(e.id));
      const failRate = attempts ? (r?.failures ?? 0) / attempts : 0;
      const score = (state === 'attention' ? 2 : 0) + (unresolved.get(e.id)?.reduce((s, m) => s + m.misses, 0) ?? 0) * 0.5 + (attempts >= 2 ? failRate : 0);
      return { e, score };
    })
    .filter((x) => x.score >= 0.4);
  return scored.sort((a, b) => b.score - a.score || a.e.id.localeCompare(b.e.id)).map((x) => x.e);
}

export function dueEntries(ctx: BuildContext, pool: Entry[]): Entry[] {
  return pool
    .filter((e) => {
      const r = ctx.records.get(e.id);
      return r ? isDueToday(r, ctx.now) : false;
    })
    .sort((a, b) => overdueRatio(ctx.records.get(b.id)!, ctx.now) - overdueRatio(ctx.records.get(a.id)!, ctx.now) || a.id.localeCompare(b.id));
}

/**
 * Chooses which of an application's sentences to ask: one the learner has never answered
 * first, then one not yet answered correctly, then the least recently asked. This is what
 * makes a second visit to an application test it in a different sentence.
 */
export function pickQuestion(ctx: BuildContext, e: Entry, formats: QuestionFormat[], rand: () => number, avoid?: Set<string>, prefer?: (id: string) => number): string | null {
  if (!formats.includes('blank-typed')) return null;
  const flagged = new Set(ctx.settings.flaggedQuestions);
  const r = ctx.records.get(e.id);
  const seen = new Set(r?.questionsSeen ?? []);
  const right = new Set(r?.questionsCorrect ?? []);
  const lastAsked = new Map((r?.history ?? []).map((h, i) => [h.q ?? '', i]));
  const variants = variantsFor(ctx.index, e).filter((v) => !flagged.has(v.id) && !avoid?.has(v.id));
  const scored = variants.map((v) => {
    let w = rand();
    if (!seen.has(v.id)) w += 4;
    else if (!right.has(v.id)) w += 2;
    w -= ((lastAsked.get(v.id) ?? -1) + 1) / 10;
    w += prefer?.(v.id) ?? 0;
    return { v, w };
  });
  scored.sort((x, y) => y.w - x.w);
  for (const { v } of scored) if (buildQuestion(ctx.index, v.id, ctx.seed)) return v.id;
  return null;
}

/** Applications whose two-sentence minimum the learner has not completed yet, started ones first. */
export function untestedTwice(ctx: BuildContext, pool: Entry[]): Entry[] {
  const count = (e: Entry) => ctx.records.get(e.id)?.questionsSeen?.length ?? 0;
  return pool.filter((e) => count(e) < MIN_QUESTIONS).sort((x, y) => count(y) - count(x));
}

/** Reorders so the same headword never appears twice in a row and no format three times running. */
export function interleave(ids: string[], index: KbIndex): string[] {
  const left = [...ids];
  const out: string[] = [];
  const key = (id: string) => {
    const e = index.byId.get(id.split('|')[0]!);
    return e ? headKey(e) : id;
  };
  const fmt = (id: string) => id.split('|')[1];
  while (left.length) {
    const prev = out.at(-1);
    const prev2 = out.at(-2);
    let i = left.findIndex((id) => (!prev || key(id) !== key(prev)) && !(prev && prev2 && fmt(prev) === fmt(prev2) && fmt(id) === fmt(prev)));
    if (i < 0) i = left.findIndex((id) => !prev || key(id) !== key(prev));
    if (i < 0) i = 0;
    out.push(left.splice(i, 1)[0]!);
  }
  return out;
}

function fill(ctx: BuildContext, sources: { entries: Entry[]; max: number }[], length: number, formats: QuestionFormat[], rand: () => number, maxPerTopic = Infinity, start: string[] = [], prefer?: (id: string) => number): string[] {
  const used = new Set<string>(start.map((id) => id.split('|')[0]!));
  const usedKeys = new Map<string, number>();
  const perTopic = new Map<string, number>();
  for (const id of start) {
    const e = ctx.index.byId.get(id.split('|')[0]!);
    if (!e) continue;
    perTopic.set(primaryTopic(e), (perTopic.get(primaryTopic(e)) ?? 0) + 1);
    usedKeys.set(headKey(e), (usedKeys.get(headKey(e)) ?? 0) + 1);
  }
  const ids: string[] = [...start];
  for (const src of sources) {
    let taken = 0;
    for (const e of src.entries) {
      if (ids.length >= length || taken >= src.max) break;
      if (used.has(e.id)) continue;
      if ((perTopic.get(primaryTopic(e)) ?? 0) >= maxPerTopic) continue;
      // Avoid near-identical items: at most two rows with the same headword per session.
      if ((usedKeys.get(headKey(e)) ?? 0) >= 2) continue;
      const q = pickQuestion(ctx, e, formats, rand, undefined, prefer);
      if (!q) continue;
      used.add(e.id);
      usedKeys.set(headKey(e), (usedKeys.get(headKey(e)) ?? 0) + 1);
      perTopic.set(primaryTopic(e), (perTopic.get(primaryTopic(e)) ?? 0) + 1);
      ids.push(q);
      taken++;
    }
  }
  return ids;
}

export function buildSession(mode: ModeId, ctx: BuildContext, config: ModeConfig = {}): BuildResult {
  const def = MODES[mode];
  const rand = rng(ctx.seed);
  const formats = def.formats;
  const length = mode === 'standard' ? STANDARD_QUIZ_LENGTH : mode === 'diagnostic' ? DIAGNOSTIC_LENGTH : Math.max(1, Math.min(60, config.length ?? def.defaultLength));
  const pool = ctx.index.entries.filter((e) => isEligible(e, ctx.settings) && matchesFilters(e, config));
  if (!pool.length) return { ok: false, reason: 'No entries match these filters.' };
  const seen = pool.filter((e) => ctx.records.has(e.id));
  const unseen = newOrder(ctx, pool.filter((e) => !ctx.records.has(e.id)));
  const due = dueEntries(ctx, pool);
  const weak = weakEntries(ctx, seen);
  const mixedSeen = shuffle(seen, rand);
  const everything = shuffle(pool, rand);
  const all = (n = length) => ({ entries: everything, max: n });

  let ids: string[] = [];
  switch (mode) {
    case 'standard': {
      const plan = [
        { entries: due, max: 4 },
        { entries: weak, max: 2 },
        { entries: unseen, max: 3 },
        { entries: mixedSeen, max: 10 },
        { entries: unseen, max: 10 },
        all(10),
      ];
      // No group takes more than 7 of the 10 (prepositions are about three quarters of the database); if a
      // filtered pool cannot honour that, the remaining places are filled without the cap.
      ids = fill(ctx, plan, STANDARD_QUIZ_LENGTH, formats, rand, STANDARD_MAX_PER_TOPIC);
      if (ids.length < STANDARD_QUIZ_LENGTH) ids = fill(ctx, plan, STANDARD_QUIZ_LENGTH, formats, rand, Infinity, ids);
      if (ids.length !== STANDARD_QUIZ_LENGTH) {
        return { ok: false, reason: `A standard quiz needs exactly ${STANDARD_QUIZ_LENGTH} distinct questions; only ${ids.length} could be built from the available entries.` };
      }
      break;
    }
    case 'coverage': {
      const open = untestedTwice(ctx, shuffle(pool, rand));
      if (!open.length) return { ok: false, reason: 'Every application in this selection has been tested on two different sentences.' };
      ids = fill(ctx, [{ entries: open, max: length }], length, formats, rand);
      break;
    }
    case 'quick':
    case 'topic':
    case 'fill':
    case 'mcq':
    case 'error':
    case 'sentence':
    case 'context':
      ids = fill(ctx, [{ entries: due, max: Math.ceil(length / 2) }, { entries: weak, max: Math.ceil(length / 4) }, { entries: mixedSeen, max: length }, { entries: unseen, max: length }, all()], length, formats, rand);
      break;
    case 'recall':
      ids = fill(ctx, [{ entries: due, max: length }, { entries: mixedSeen, max: length }, { entries: unseen, max: length }], length, formats, rand);
      break;
    case 'weakness':
      if (!weak.length) return { ok: false, reason: 'No weak spots yet. Weak items appear after you miss something more than once.' };
      ids = fill(ctx, [{ entries: weak, max: length }], length, formats, rand);
      break;
    case 'revision':
      if (!due.length) return { ok: false, reason: 'Nothing is due right now. Reviews appear here when their interval is up.' };
      ids = fill(ctx, [{ entries: due, max: length }], length, formats, rand);
      break;
    case 'mixed': {
      const byDiff = [1, 2, 3].map((d) => shuffle(pool.filter((e) => e.difficulty === d), rand));
      const round: Entry[] = [];
      for (let i = 0; round.length < pool.length && i < pool.length; i++) for (const list of byDiff) if (list[i]) round.push(list[i]!);
      ids = fill(ctx, [{ entries: due, max: Math.floor(length / 3) }, { entries: round, max: length }], length, formats, rand);
      break;
    }
    case 'exam': {
      const dist = config.distribution ?? {};
      const topics = (Object.keys(dist) as Topic[]).filter((t) => (dist[t] ?? 0) > 0);
      if (topics.length) {
        const total = topics.reduce((s, t) => s + (dist[t] ?? 0), 0);
        const parts: { entries: Entry[]; max: number }[] = topics.map((t) => ({ entries: shuffle(pool.filter((e) => primaryTopic(e) === t), rand), max: Math.round(((dist[t] ?? 0) / total) * length) }));
        ids = fill(ctx, [...parts, all()], length, formats, rand);
      } else ids = fill(ctx, [all()], length, formats, rand);
      break;
    }
    case 'notebook': {
      const open = ctx.mistakes.filter((m) => !m.resolved).sort((a, b) => b.lastMissed - a.lastMissed);
      if (!open.length) return { ok: false, reason: 'Your Mistake Notebook has no unresolved items.' };
      const flagged = new Set(ctx.settings.flaggedQuestions);
      const seenEntries = new Set<string>();
      for (const m of open) {
        if (ids.length >= length || seenEntries.has(m.entryId)) continue;
        const e = ctx.index.byId.get(m.entryId);
        if (!e) continue;
        const exact = !flagged.has(m.questionId) && buildQuestion(ctx.index, m.questionId, ctx.seed) ? m.questionId : pickQuestion(ctx, e, OBJECTIVE, rand);
        if (exact) {
          ids.push(exact);
          seenEntries.add(m.entryId);
        }
      }
      return ids.length ? { ok: true, questionIds: ids } : { ok: false, reason: 'No notebook questions could be rebuilt.' };
    }
    case 'mastery': {
      const policy = policyFrom(ctx.settings);
      const learned = shuffle(seen.filter((e) => ['reviewing', 'provisional', 'mastered'].includes(masteryState(ctx.records.get(e.id), policy))), rand);
      if (learned.length < 3) return { ok: false, reason: 'Mastery Challenge unlocks once a few items have been reviewed successfully on separate days.' };
      ids = fill(ctx, [{ entries: learned, max: length }], length, formats, rand);
      break;
    }
    case 'learn':
      if (!unseen.length) return { ok: false, reason: 'Every entry has been introduced. Keep reviewing to reach mastery.' };
      // The study card shows the database examples, so the check prefers a sentence that is not one of them.
      ids = fill(ctx, [{ entries: unseen, max: length }], length, formats, rand, Infinity, [], (id) => (/\|a[^|]*$/.test(id) ? 8 : 0));
      return ids.length ? { ok: true, questionIds: ids } : { ok: false, reason: 'No new items could be built.' };
    case 'diagnostic': {
      // Roughly proportional to the database, with every group represented.
      const strata: [Topic, number][] = [['preposition', 12], ['phrasal-verb', 3], ['prepositional-verb', 1], ['phrasal-prepositional-verb', 1], ['collocation', 1], ['sentence-construction', 2]];
      const parts = strata.map(([t, n]) => {
        const list = pool.filter((e) => primaryTopic(e) === t);
        const byDiff = [1, 2, 3].map((d) => shuffle(list.filter((e) => e.difficulty === d), rand));
        const mix: Entry[] = [];
        for (let i = 0; i < list.length; i++) for (const l of byDiff) if (l[i]) mix.push(l[i]!);
        return { entries: mix, max: n };
      });
      ids = fill(ctx, [...parts, all(DIAGNOSTIC_LENGTH)], DIAGNOSTIC_LENGTH, formats, rand);
      break;
    }
  }
  if (!ids.length) return { ok: false, reason: 'No questions could be built for this selection.' };
  return { ok: true, questionIds: interleave(ids, ctx.index) };
}
