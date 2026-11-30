// Structural validation of a built knowledge base. Used by the importer (to fail fast),
// by the tests, and by the app's data screen.
import type { CategoryId, KnowledgeBase, Topic } from '../types.ts';
import { CATEGORY_LABEL } from './psf.ts';

export interface ValidationIssue {
  level: 'error' | 'warning';
  id: string;
  message: string;
}

const CATEGORIES = new Set(Object.keys(CATEGORY_LABEL) as CategoryId[]);
const TOPICS = new Set<Topic>(['preposition', 'collocation', 'phrasal-verb', 'prepositional-verb', 'phrasal-prepositional-verb', 'sentence-construction']);
export const ENTRY_ID = /^[A-Z]{1,2}-\d{4}$/;

export function validateKnowledgeBase(kb: KnowledgeBase): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const ids = new Set<string>();
  for (const e of kb.entries) {
    const err = (message: string) => issues.push({ level: 'error', id: e.id, message });
    if (ids.has(e.id)) err('duplicate id');
    ids.add(e.id);
    if (!ENTRY_ID.test(e.id)) err('id does not match the X-0000 format');
    if (!/^PCPV-[A-Z]\d{4}$/.test(e.workbookId)) err('workbook id does not match PCPV-X0000');
    if (!e.term) err('missing construction');
    if (!e.meaning) err('missing meaning');
    if (!e.examples.length) err('missing example');
    if (!e.mainWord) err('missing main prepositional word');
    if (!CATEGORIES.has(e.category)) err(`invalid category ${e.category}`);
    if (![1, 2, 3].includes(e.difficulty)) err(`invalid difficulty ${e.difficulty}`);
    if (e.topics.length !== 1 || !TOPICS.has(e.topics[0]!)) err(`invalid topic ${e.topics.join(',')}`);
    if (!e.source.length) err('no source reference');

  }
  for (const e of kb.entries) {
    for (const r of e.related) {
      if (!ids.has(r)) issues.push({ level: 'warning', id: e.id, message: `cross-reference ${r} is not in the database` });
      if (r === e.id) issues.push({ level: 'error', id: e.id, message: 'entry references itself' });
    }
  }
  const retiredIds = new Set<string>();
  for (const r of kb.retired) {
    if (ids.has(r.id)) issues.push({ level: 'error', id: r.id, message: 'retired entry is also active' });
    if (retiredIds.has(r.id)) issues.push({ level: 'error', id: r.id, message: 'duplicate retired entry' });
    retiredIds.add(r.id);
    if (r.mergedInto && !ids.has(r.mergedInto)) issues.push({ level: 'error', id: r.id, message: `merged into missing entry ${r.mergedInto}` });
  }
  const withQuestions = new Set(kb.questions.map((q) => q.entryId));
  for (const e of kb.entries) {
    // Only a row with no question at all may be held (reference only); every other row is practised.
    if (e.held && withQuestions.has(e.id)) issues.push({ level: 'error', id: e.id, message: 'held entry still has questions' });
    if (!e.held && !withQuestions.has(e.id)) issues.push({ level: 'error', id: e.id, message: 'active entry has no question' });
  }
  const qids = new Set<string>();
  for (const q of kb.questions) {
    const err = (message: string) => issues.push({ level: 'error', id: q.id, message });
    if (qids.has(q.id)) err('duplicate question id');
    qids.add(q.id);
    const [entryId, format, variant] = q.id.split('|');
    if (entryId !== q.entryId || format !== 'blank-typed' || !variant) err('question id does not match its entry');
    if (!ids.has(q.entryId)) err(`question's entry ${q.entryId} is missing`);
    if ((q.sentence.match(/___/g) ?? []).length !== 1) err('sentence must contain exactly one ___');
    if (!q.answer || !q.accepted.includes(q.answer)) err('answer missing from accepted answers');
    if (q.nearMiss.some((w) => q.accepted.includes(w))) err('near miss is also an accepted answer');
    if (q.status !== 'verified') err('only verified questions may be stored');
    // The rules of the 2026-11-19 audit, re-checked on the stored bank.
    if (q.answer.includes(' ')) err('multi-word answer');
    if (q.answer === '—' || q.accepted.includes('—')) err('no-preposition answer');
    if (q.cue && !/^(Rewrite|Combine|Change|Begin|Transform)\b/.test(q.cue)) err('cue shown before answering');
  }
  return issues;
}
