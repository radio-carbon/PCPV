// End-to-end build: PCPV_DATABASE.xlsx (sheet PSF_MASTER) + the authored question file -> versioned
// knowledge base (entries + question bank) and an import report.
import type { KnowledgeBase, RetiredEntry } from '../types.ts';
import { hash } from '../lang.ts';
import { readWorkbook } from './xlsx.ts';
import { CATEGORY_LABEL, readPsfWorkbook, SOURCE_XLSX } from './psf.ts';
import { buildBank, type BankInputs, type BankReport } from './bank.ts';
import { validateKnowledgeBase, type ValidationIssue } from './validate.ts';

/** 3 = PSF master database with a stored fill-in-the-blank question bank. */
export const SCHEMA_VERSION = 3;

/** `held` reason for a row whose constructions need no preposition in a blank. */
export const REFERENCE_ONLY = 'Reference only: no blank in this construction needs a preposition, so it is not tested';

export const QUESTION_FILE = 'data/psf-questions.tsv';
export const REVIEW_FILE = 'data/psf-question-review.json';
/** The previous database, read only for its list of retired entries. */
export const PREVIOUS_DB = 'data/legacy/pcpv-db-v2.json';

export interface ImportReport {
  dataVersion: string;
  workbook: string;
  sheetRows: Record<string, number>;
  indexCounts: Record<string, number>;
  /** Rows on PSF_MASTER and entries built from them: the two must be equal. */
  masterRows: number;
  entries: number;
  retiredByDisposition: Record<string, number>;
  byTopic: Record<string, number>;
  byCategory: Record<string, number>;
  byDifficulty: Record<string, number>;
  byRelevance: Record<string, number>;
  byOrigin: Record<string, number>;
  byVerification: Record<string, number>;
  reviewFlagged: { id: string; flags: string[] }[];
  bank: BankReport;
  workbookErrors: string[];
  validation: ValidationIssue[];
}

const count = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});

/**
 * `earlierRetired`: the retired list of the previous database, so that progress archived from
 * an entry that existed only in an older version (v1's P- core entries) keeps its label.
 */
export function buildKnowledgeBase(xlsx: Uint8Array, inputs: BankInputs, earlierRetired: RetiredEntry[] = []): { kb: KnowledgeBase; report: ImportReport } {
  const wb = readPsfWorkbook(readWorkbook(xlsx));
  const activeIds = new Set(wb.rows.map((r) => r.entry.id));
  for (const r of earlierRetired) {
    if (!activeIds.has(r.id) && !wb.retired.some((x) => x.id === r.id)) wb.retired.push({ ...r, mergedInto: r.mergedInto && activeIds.has(r.mergedInto) ? r.mergedInto : null });
  }
  wb.retired.sort((a, b) => a.id.localeCompare(b.id));
  const rows = [...wb.rows].sort((a, b) => a.entry.id.localeCompare(b.entry.id));
  const entries = rows.map((r) => r.entry);
  const { questions, report: bank } = buildBank(rows, inputs);
  // A row with no question that needs a preposition (zero-preposition rows, pronoun-case rows)
  // stays in the Explorer as reference but is held out of practice, plans and statistics.
  for (const c of bank.referenceOnly) {
    const row = rows.find((r) => r.entry.id === c.entryId)!;
    row.entry.held = REFERENCE_ONLY;
  }
  const workbookErrors = [...wb.errors, ...bank.authoredErrors];
  if (entries.length !== wb.sheetRows.PSF_MASTER) workbookErrors.push(`${wb.sheetRows.PSF_MASTER} rows on PSF_MASTER but ${entries.length} entries were built`);

  const body = { entries, questions, retired: wb.retired };
  const dataVersion = `3.0.0+${hash(JSON.stringify(body)).toString(16).padStart(8, '0')}`;
  const kb: KnowledgeBase = { schemaVersion: SCHEMA_VERSION, dataVersion, generatedFrom: [SOURCE_XLSX, QUESTION_FILE, REVIEW_FILE, PREVIOUS_DB], ...body };
  const validation = [...workbookErrors.map((message) => ({ level: 'error' as const, id: 'workbook', message })), ...validateKnowledgeBase(kb)];

  const report: ImportReport = {
    dataVersion,
    workbook: SOURCE_XLSX,
    sheetRows: wb.sheetRows,
    indexCounts: wb.indexCounts,
    masterRows: wb.sheetRows.PSF_MASTER ?? 0,
    entries: entries.length,
    retiredByDisposition: count(wb.retired.map((r) => r.disposition)),
    byTopic: count(entries.map((e) => e.topics[0] ?? '')),
    byCategory: count(entries.map((e) => CATEGORY_LABEL[e.category])),
    byDifficulty: count(entries.map((e) => String(e.difficulty))),
    byRelevance: count(entries.map((e) => e.examRelevance)),
    byOrigin: count(entries.map((e) => e.origin)),
    byVerification: count(entries.map((e) => e.verificationNote)),
    reviewFlagged: entries.filter((e) => e.reviewFlags.length).map((e) => ({ id: e.id, flags: e.reviewFlags })),
    bank,
    workbookErrors,
    validation,
  };
  return { kb, report };
}
