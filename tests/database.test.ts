// PCPV_DATABASE import (sheet PSF_MASTER) and the fill-in-the-blank question bank.
import { describe, expect, it } from 'vitest';
import { readWorkbook } from '../src/core/import/xlsx.ts';
import { CONSTRUCTION_CATEGORY, internalId, memberWords, readPsfWorkbook } from '../src/core/import/psf.ts';
import { buildBank, fromAuthored, parseAuthored, tooSimilar, verify, type Candidate } from '../src/core/import/bank.ts';
import { buildKnowledgeBase } from '../src/core/import/pipeline.ts';
import { MIN_QUESTIONS, NO_PREP } from '../src/core/engine/questions.ts';
import { bankCoverage } from '../src/core/engine/analytics.ts';
import { createIndex } from '../src/core/engine/kb.ts';
import { normalizeAnswer } from '../src/core/lang.ts';
import { committedKb, makeXlsx, realBuild, row, sources } from './helpers.ts';

const { kb, report } = realBuild();
const byEntry = new Map<string, typeof kb.questions>();
for (const q of kb.questions) byEntry.set(q.entryId, [...(byEntry.get(q.entryId) ?? []), q]);

describe('PCPV_DATABASE import', () => {
  const sheet = readWorkbook(sources().xlsx).find((s) => s.name === 'PSF_MASTER')!;

  it('imports every row of PSF_MASTER and drops none', () => {
    expect(sheet.rows.length - 1).toBe(2872);
    expect(kb.entries).toHaveLength(2872);
    expect(report.masterRows).toBe(report.entries);
    // Rows whose blanks would need no preposition are kept as reference, held out of practice.
    const held = kb.entries.filter((e) => e.held);
    expect(held.map((e) => e.workbookId).sort()).toEqual(report.bank.referenceOnly.map((c) => c.workbookId).sort());
    for (const e of held) expect(byEntry.has(e.id), e.id).toBe(false);
    expect(held.length).toBeLessThan(60);
  });

  it('has no workbook, question-file or validation errors', () => {
    expect(report.workbookErrors).toEqual([]);
    expect(report.validation.filter((v) => v.level === 'error')).toEqual([]);
  });

  it('agrees with the counts the workbook itself computes on PSF_INDEX', () => {
    expect(report.indexCounts['Total entries']).toBe(kb.entries.length);
    for (const [label, cat] of Object.entries(CONSTRUCTION_CATEGORY)) expect(kb.entries.filter((e) => e.category === cat).length, label).toBe(report.indexCounts[label]);
  });

  it('maps all 18 construction categories', () => {
    expect(new Set(kb.entries.map((e) => e.category)).size).toBe(18);
  });

  it('keeps stable IDs: every entry is traceable to its workbook row', () => {
    for (const e of kb.entries) {
      expect(internalId(e.workbookId)).toBe(e.id);
      expect(e.source[0]).toMatchObject({ file: 'PCPV_DATABASE.xlsx', sheet: 'PSF_MASTER', originalId: e.workbookId });
    }
    expect(internalId('PCPV-A0002')).toBe('A-0002');
    // v1 used P-0001…P-0009 for entries that no longer exist; PSF's P series must not inherit that progress.
    expect(internalId('PCPV-P0001')).toBe('PN-0001');
  });

  it('keeps the earlier databases\' retired entries as labels only', () => {
    const active = new Set(kb.entries.map((e) => e.id));
    expect(kb.retired.every((r) => !active.has(r.id))).toBe(true);
    expect(kb.retired.filter((r) => /^P-/.test(r.id))).toHaveLength(9);
  });

  it('is idempotent and matches the committed database', () => {
    const s = sources();
    expect(JSON.stringify(buildKnowledgeBase(s.xlsx, s.inputs, s.previousRetired).kb)).toBe(JSON.stringify(kb));
    expect(committedKb().dataVersion).toBe(kb.dataVersion);
  });
});

describe('question bank', () => {
  it('reaches 100% coverage: every application has at least two verified questions', () => {
    const missing = kb.entries.filter((e) => !e.held && (byEntry.get(e.id)?.length ?? 0) < MIN_QUESTIONS);
    expect(missing.map((e) => e.workbookId)).toEqual([]);
    expect(report.bank.coveragePercent).toBe(100);
    const cov = bankCoverage(createIndex(kb));
    expect(cov.covered).toBe(kb.entries.filter((e) => !e.held).length);
    expect(cov.questions).toBe(kb.questions.length);
  });

  it('computes coverage from the bank, not from a stored figure', () => {
    const one = { ...kb, questions: kb.questions.filter((q) => q.entryId !== 'A-0002' || q.id.endsWith('|e1')) };
    const cov = bankCoverage(createIndex(one));
    expect(cov.covered).toBe(kb.entries.filter((e) => !e.held).length - 1);
    expect(cov.incomplete.map((x) => x.id)).toEqual(['A-0002']);
  });

  it('every question is traceable to its entry and well formed', () => {
    const ids = new Set(kb.entries.map((e) => e.id));
    for (const q of kb.questions) {
      expect(ids.has(q.entryId), q.id).toBe(true);
      expect(q.id.startsWith(`${q.entryId}|blank-typed|`)).toBe(true);
      expect(q.sentence.split('___')).toHaveLength(2);
      expect(q.accepted).toContain(q.answer);
      expect(q.status).toBe('verified');
      for (const a of q.accepted) expect(a === NO_PREP || a === normalizeAnswer(a), q.id).toBe(true);
      for (const w of q.nearMiss) expect(q.accepted, q.id).not.toContain(w);
    }
    expect(new Set(kb.questions.map((q) => q.id)).size).toBe(kb.questions.length);
  });

  it('never stores the same sentence twice, and an entry\'s questions are genuinely different sentences', () => {
    const seen = new Set<string>();
    for (const q of kb.questions) {
      const k = normalizeAnswer(q.sentence);
      expect(seen.has(k), q.id).toBe(false);
      seen.add(k);
    }
    for (const qs of byEntry.values()) {
      const full = qs.map((q) => ({ ...q, full: q.sentence.replace('___', q.answer === NO_PREP ? '' : q.answer) }) as Candidate);
      for (let i = 0; i < full.length; i++) for (let j = i + 1; j < full.length; j++) expect(tooSimilar(full[i]!, full[j]!), `${full[i]!.id} / ${full[j]!.id}`).toBe(false);
    }
  });

  it('tests one word per blank: a multi-word expression is tested one constituent at a time', () => {
    for (const q of kb.questions) {
      expect(q.answer.includes(' '), q.id).toBe(false);
      for (const a of q.accepted) expect(!a.includes(' ') || a === 'on to', q.id).toBe(true);
    }
    // put up with: the particle and the preposition are each tested in their own blank.
    const e88 = byEntry.get('E-0088')!.map((q) => q.answer);
    expect(e88.every((a) => a === 'up' || a === 'with')).toBe(true);
    // in front of (workbook one-word test items): "___ front of" -> in, "in front ___" -> of.
    const frames = kb.questions.filter((q) => q.origin === 'database-test-item');
    expect(frames.length).toBeGreaterThan(150);
    expect(frames.some((q) => /___ front of/.test(q.sentence) && q.answer === 'in')).toBe(true);
    expect(kb.questions.some((q) => /in front ___/.test(q.sentence) && q.answer === 'of')).toBe(true);
  });

  it('every blank needs a preposition: no "no preposition" answers', () => {
    expect(kb.questions.filter((q) => q.answer === NO_PREP || q.accepted.includes(NO_PREP))).toEqual([]);
  });

  it('shows no hint before answering: only a transformation keeps its source sentence', () => {
    const cat = new Map(kb.entries.map((e) => [e.id, e.category]));
    for (const q of kb.questions) if (q.cue) {
      expect(cat.get(q.entryId), q.id).toBe('transformation');
      expect(q.cue, q.id).toMatch(/^Rewrite/);
    }
    for (const q of kb.questions) if (['phrasal-verb', 'prepositional-verb', 'phrasal-prepositional-verb'].includes(cat.get(q.entryId)!) || kb.entries.find((e) => e.id === q.entryId)!.topics[0] === 'collocation') expect(q.cue, q.id).toBeUndefined();
  });

  it('a cue never gives away a multi-word answer', () => {
    for (const q of kb.questions) if (q.cue) for (const a of q.accepted) if (a.includes(' ')) expect(normalizeAnswer(q.cue).includes(a), q.id).toBe(false);
  });
});

describe('question checks', () => {
  const wb = readPsfWorkbook(readWorkbook(makeXlsx([row('PCPV-A0001', 'accuse sb of sth', 'Verb + preposition', 'of', 'He was accused of theft.', { headword: 'accuse' })])));
  const r = wb.rows[0]!;
  const authored = (text: string) => fromAuthored({ line: 1, entryId: 'A-0001', text }) as Candidate;

  it('parses the authored-question syntax', () => {
    const q = authored('The police accused the clerk [of|for~with] forging the cheque.');
    expect(q.sentence).toBe('The police accused the clerk ___ forging the cheque.');
    expect(q.accepted).toEqual(['of', 'for']);
    expect(q.nearMiss).toEqual(['with']);
    expect(authored('She insisted [Ø] that she was right.').accepted).toEqual([NO_PREP]);
    expect(parseAuthored('A0001\tNo blank here.').lines).toHaveLength(1);
    expect(typeof fromAuthored({ line: 1, entryId: 'A-0001', text: 'No blank here.' })).toBe('string');
  });

  it('rejects a blank that does not test a preposition of the construction', () => {
    expect(verify(authored('The police [accused] the clerk of forging the cheque.'), r, new Set())).not.toEqual([]);
    expect(verify(authored('The police accused the clerk [of] forging the cheque.'), r, new Set())).toEqual([]);
  });

  it('rejects fragments and alternatives in the sentence', () => {
    expect(verify(authored('accused [of] theft'), r, new Set())).not.toEqual([]);
    expect(verify(authored('He was accused [of] theft/fraud by the bank.'), r, new Set())).not.toEqual([]);
  });

  it('does not count a name-swapped copy as a second question', () => {
    const a = authored('Ravi was accused [of] stealing the old man\'s watch from the shop.');
    const b = authored('Mohan was accused [of] stealing the old man\'s watch from the shop.');
    expect(tooSimilar(a, b)).toBe(true);
    const c = authored('The police accused the clerk [of] forging the cheque.');
    expect(tooSimilar(a, c)).toBe(false);
  });

  it('reports an application with too few questions instead of hiding it', () => {
    const { report: rep } = buildBank(wb.rows, { authored: '' });
    expect(rep.covered).toBe(0);
    expect(rep.incomplete.map((x) => x.entryId)).toEqual(['A-0001']);
    const { report: ok } = buildBank(wb.rows, { authored: 'A0001\tThe police accused the clerk [of] forging the cheque.' });
    expect(ok.coveragePercent).toBe(100);
  });

  it('splits the Main / Secondary prepositional words', () => {
    expect(memberWords('to / with', '')).toEqual(['to', 'with']);
    expect(memberWords('from … of', '')).toEqual(['from', 'of']);
    expect(memberWords('Ø (no preposition)', '')).toEqual([]);
    expect(memberWords('in spite of / despite', '')).toEqual(['in spite of', 'despite']);
  });
});

describe('synthetic workbook', () => {
  const build = (rows: string[][], index?: Record<string, number>) => buildKnowledgeBase(makeXlsx(rows, index), { authored: '' }).report;

  it('rejects an unknown construction category instead of dropping the row silently', () => {
    expect(build([row('PCPV-A0001', 'depend on sth', 'Odd class', 'on', 'It depends on you.')]).workbookErrors.join()).toMatch(/unknown construction category/);
  });

  it('rejects a repeated ID', () => {
    const rep = build([row('PCPV-A0001', 'depend on sth', 'Verb + preposition', 'on', 'It depends on you.'), row('PCPV-A0001', 'rely on sth', 'Verb + preposition', 'on', 'You can rely on me.')]);
    expect(rep.workbookErrors.join()).toMatch(/duplicate ID/);
  });

  it('stops when PSF_INDEX disagrees with the rows', () => {
    expect(build([row('PCPV-A0001', 'depend on sth', 'Verb + preposition', 'on', 'It depends on you.')], { 'Total entries': 5 }).workbookErrors.join()).toMatch(/PSF_INDEX/);
  });

  it('rejects a workbook without PSF_MASTER', () => {
    expect(() => readPsfWorkbook([])).toThrow(/PSF_MASTER/);
  });
});
