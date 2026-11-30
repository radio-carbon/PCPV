// In-memory index over the knowledge base, built once at start-up.
import type { BankQuestion, Entry, KnowledgeBase, RetiredEntry, Topic } from '../types.ts';

export interface KbIndex {
  kb: KnowledgeBase;
  /** The active learning set: every quiz, plan and statistic uses these. */
  entries: Entry[];
  /** Every entry (the same list since PSF: no row is held back). */
  allEntries: Entry[];
  byId: Map<string, Entry>;
  activeIds: Set<string>;
  retiredById: Map<string, RetiredEntry>;
  /** The question bank, by the entry (application) each question tests. */
  questionsByEntry: Map<string, BankQuestion[]>;
  questionById: Map<string, BankQuestion>;
}

export const headKey = (e: Entry) => (e.headword || e.term).toLowerCase().split(/[\s/]+/)[0] ?? e.id;

export const TOPICS: Topic[] = ['preposition', 'collocation', 'phrasal-verb', 'prepositional-verb', 'phrasal-prepositional-verb', 'sentence-construction'];

export function primaryTopic(e: Entry): Topic {
  return e.topics[0] ?? 'preposition';
}

export function createIndex(kb: KnowledgeBase): KbIndex {
  const entries = kb.entries.filter((e) => !e.held);
  const byId = new Map(kb.entries.map((e) => [e.id, e]));
  const questionsByEntry = new Map<string, BankQuestion[]>();
  for (const q of kb.questions) {
    const list = questionsByEntry.get(q.entryId);
    if (list) list.push(q);
    else questionsByEntry.set(q.entryId, [q]);
  }
  return {
    kb,
    entries,
    allEntries: kb.entries,
    byId,
    activeIds: new Set(entries.map((e) => e.id)),
    retiredById: new Map((kb.retired ?? []).map((r) => [r.id, r])),
    questionsByEntry,
    questionById: new Map(kb.questions.map((q) => [q.id, q])),
  };
}
