import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import type { KnowledgeBase } from '../src/core/types.ts';
import { buildKnowledgeBase, PREVIOUS_DB, QUESTION_FILE, REVIEW_FILE } from '../src/core/import/pipeline.ts';
import { PSF_COLUMNS, SOURCE_XLSX } from '../src/core/import/psf.ts';
import type { BankInputs } from '../src/core/import/bank.ts';
import { defaultSettings } from '../src/core/store/db.ts';
import type { BuildContext } from '../src/core/engine/session.ts';
import { createIndex } from '../src/core/engine/kb.ts';

export const root = resolve(import.meta.dirname, '..');
const json = (p: string) => JSON.parse(readFileSync(resolve(root, p), 'utf8'));

export const sources = () => {
  const review = json(REVIEW_FILE);
  const inputs: BankInputs = {
    authored: readFileSync(resolve(root, QUESTION_FILE), 'utf8'),
    rejectExamples: review.rejectExamples,
    amendExamples: review.amendExamples,
    approvedAnswers: review.approvedAnswers,
    nearMissReview: review.nearMiss,
  };
  return { xlsx: new Uint8Array(readFileSync(resolve(root, SOURCE_XLSX))), inputs, previousRetired: json(PREVIOUS_DB).retired };
};

let cached: ReturnType<typeof buildKnowledgeBase> | null = null;
export function realBuild() {
  if (!cached) {
    const s = sources();
    cached = buildKnowledgeBase(s.xlsx, s.inputs, s.previousRetired);
  }
  return cached;
}

export const committedKb = (): KnowledgeBase => json('src/data/pcpv-db.json');
/** The 1,384-entry database of PCPV v1 and the 904-row database of v2, kept for migration tests. */
export const legacyKb = (): KnowledgeBase => json('data/legacy/pcpv-db-v1.json');
export const v2Kb = (): KnowledgeBase => json('data/legacy/pcpv-db-v2.json');

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const col = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : `A${String.fromCharCode(65 + i - 26)}`);

function sheetXml(rows: string[][]): string {
  return rows
    .map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join('')}</row>`)
    .join('');
}

type Extra = Partial<Record<'pattern' | 'example2' | 'meaning' | 'secondary' | 'category' | 'headword' | 'errors' | 'variants' | 'difficulty' | 'priority' | 'status', string>>;

/** One PSF_MASTER row: `row('PCPV-A0001', 'depend on sth', 'Verb + preposition', 'on', 'It depends on the weather.')`. */
export const row = (id: string, construction: string, constructionCategory: string, main: string, example: string, extra: Extra = {}): string[] => {
  const cells: Record<string, string> = {
    ID: id,
    Construction: construction,
    'Grammatical Pattern': extra.pattern ?? 'V + prep + N',
    'Example Sentence 1': example,
    'Example Sentence 2': extra.example2 ?? '',
    'Meaning and Grammatical Application': extra.meaning ?? `Meaning of ${construction}`,
    'Main Prepositional Word': main,
    'Secondary Prepositional Word(s)': extra.secondary ?? '',
    'Word Function': 'Preposition',
    Category: extra.category ?? 'Preposition',
    'Construction Category': constructionCategory,
    Headword: extra.headword ?? construction.split(' ')[0]!,
    'Commonly Preceded By': 'subject',
    'Commonly Followed By': 'noun',
    'Common Errors (incorrect forms)': extra.errors ?? '',
    'Accepted Variants': extra.variants ?? '',
    'ICSE Question Type': 'Fill in the preposition',
    'ICSE Relevance': 'ICSE syllabus relevance (topic-level: prepositions)',
    'Exam Priority': extra.priority ?? 'High',
    Difficulty: extra.difficulty ?? 'Intermediate',
    Tags: `prep:${main}`,
    'Prepositional Words (search key)': `|${main}|`,
    'Entry Origin': 'New (PSF expansion)',
    'Verification Status': extra.status ?? 'Verified',
    Source: 'PSF expansion',
  };
  return PSF_COLUMNS.map((c) => cells[c] ?? '');
};

/** A minimal PSF workbook: PSF_MASTER with the given rows and, optionally, a PSF_INDEX sheet. */
export function makeXlsx(rows: string[][], index?: Record<string, number>): Uint8Array {
  const sheets: [string, string[][]][] = [['PSF_MASTER', [[...PSF_COLUMNS], ...rows]]];
  if (index) sheets.push(['PSF_INDEX', [['PSF index'], ...Object.entries(index).map(([k, v]) => [k, String(v)])]]);
  const files: Record<string, Uint8Array> = {};
  const rels: string[] = [];
  const names: string[] = [];
  sheets.forEach(([name, data], i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`<worksheet><sheetData>${sheetXml(data)}</sheetData></worksheet>`);
    rels.push(`<Relationship Id="r${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`);
    names.push(`<sheet name="${esc(name)}" sheetId="${i + 1}" r:id="r${i + 1}"/>`);
  });
  files['xl/workbook.xml'] = strToU8(`<workbook><sheets>${names.join('')}</sheets></workbook>`);
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<Relationships>${rels.join('')}</Relationships>`);
  return zipSync(files);
}

export function ctxFor(kb: KnowledgeBase, now = new Date('2026-11-16T10:00:00').getTime(), seed = 1): BuildContext {
  return { index: createIndex(kb), records: new Map(), mistakes: [], settings: defaultSettings(now), now, seed };
}
