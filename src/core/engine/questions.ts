// Builds the question a learner sees from the stored question bank.
//
// Every question is a typed fill-in-the-blank item that belongs to one database entry.
// Question IDs are stable (`${entryId}|blank-typed|${variant}`), so sessions can resume and
// the Mistake Notebook can re-ask the exact sentence.
import type { BankQuestion, Entry, Question, QuestionFormat } from '../types.ts';
import { primaryTopic, type KbIndex } from './kb.ts';

/** Shown as the answer when a construction takes no preposition. */
export const NO_PREP = '—';
/** What a learner may type when no word is needed. */
export const NO_PREP_TYPED = ['—', '-', '–', 'x', 'none', 'nothing', 'no preposition', 'no word', 'nil', 'ø', '0'];
/** An application counts as covered once it has this many distinct verified questions. */
export const MIN_QUESTIONS = 2;

/** The same line for every question, so the wording never hints at the answer. */
export const INSTRUCTION = 'Type the missing word.';

/** Explanation shown after an answer: the construction, its sense, the distinction and the classic error. */
export function explain(e: Entry): string {
  const parts = [`${e.term} — ${e.meaning.replace(/\.$/, '')}.`];
  if (e.distinction && e.distinction !== e.meaning) parts.push(e.distinction.replace(/\.?$/, '.'));
  if (e.commonErrors.length) parts.push(`Not: ${e.commonErrors.slice(0, 2).join('; ')}.`);
  return parts.join(' ');
}

/** Lists every question the bank holds for an entry (IDs only, cheap). */
export function variantsFor(index: KbIndex, entry: Entry): { id: string; format: QuestionFormat }[] {
  return (index.questionsByEntry.get(entry.id) ?? []).map((q) => ({ id: q.id, format: 'blank-typed' as const }));
}

export function materialise(entry: Entry, q: BankQuestion): Question {
  const noPrep = q.answer === NO_PREP;
  return {
    id: q.id,
    entryId: entry.id,
    workbookId: entry.workbookId,
    format: 'blank-typed',
    category: entry.category,
    categoryLabel: entry.categoryLabel,
    construction: entry.term,
    target: noPrep ? 'no preposition' : q.answer,
    instruction: INSTRUCTION,
    prompt: q.sentence,
    context: q.cue,
    accepted: noPrep ? NO_PREP_TYPED : q.accepted,
    nearMiss: q.nearMiss,
    correctDisplay: noPrep ? 'no word (—)' : q.answer,
    explanation: explain(entry),
    rule: entry.structure || undefined,
    memory: entry.notes ?? undefined,
    application: entry.meaning,
    difficulty: entry.difficulty,
    topic: primaryTopic(entry),
    origin: q.origin,
    status: q.status,
    objective: true,
  };
}

/** Rebuilds a question from its ID. Only bank questions of active entries exist. */
export function buildQuestion(index: KbIndex, id: string, _seed?: number): Question | null {
  const q = index.questionById.get(id);
  const entry = q ? index.byId.get(q.entryId) : undefined;
  if (!q || !entry || !index.activeIds.has(entry.id)) return null;
  return materialise(entry, q);
}
