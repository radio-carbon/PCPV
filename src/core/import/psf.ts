// Reads PSF_MASTER_DATABASE.xlsx. The PSF_MASTER sheet is the single source of truth: every
// row becomes one active entry (one construction, or one distinct sense of a construction).
// The archive sheets the workbook keeps (CLASSIFICATION_AUDIT) are read only to label
// progress on rows of earlier databases that are still out of scope.
//
// Workbook IDs (PCPV-A0198) map onto the internal IDs learner progress is stored under
// (A-0198). The new P series is the one exception: PCPV v1 already used P-0001…P-0009 for
// entries that no longer exist, so PSF's P rows are stored as PN-0001… and can never inherit
// that old progress.
import type { CategoryId, Difficulty, Entry, ExamPriority, ExamRelevance, RetiredEntry, SourceRef, Topic, Verification } from '../types.ts';
import { cleanText } from '../lang.ts';
import type { Sheet } from './xlsx.ts';

export const SOURCE_XLSX = 'PCPV_DATABASE.xlsx';
export const MASTER_SHEET = 'PSF_MASTER';

export const PSF_COLUMNS = [
  'ID', 'Construction', 'Grammatical Pattern', 'Example Sentence 1', 'Example Sentence 2', 'Meaning and Grammatical Application',
  'Main Prepositional Word', 'Secondary Prepositional Word(s)', 'Word Function', 'Category', 'Construction Category', 'Headword',
  'Commonly Preceded By', 'Commonly Followed By', 'Related Constructions', 'Commonly Confused Alternatives', 'Common Errors (incorrect forms)',
  'Usage Notes', 'Accepted Variants', 'ICSE Question Type', 'ICSE Relevance', 'Exam Priority', 'Difficulty', 'Tags',
  'Prepositional Words (search key)', 'Entry Origin', 'Verification Status', 'Source', 'Original Subcategory',
] as const;
type Column = (typeof PSF_COLUMNS)[number];

/** Construction Category (workbook) -> internal id. The 18 classes listed on PSF_INDEX. */
export const CONSTRUCTION_CATEGORY: Record<string, CategoryId> = {
  'Verb + preposition': 'verb-prep',
  'Adjective + preposition': 'adj-prep',
  'Noun + preposition': 'noun-prep',
  'Verb + noun + preposition (collocation)': 'verb-noun-prep',
  'Preposition + noun / fixed phrase': 'fixed-expression',
  // Renamed from 'Complex (multiword) preposition' when the workbook stopped testing multi-word
  // prepositions as a unit (15 Nov 2026). The internal id is kept so learner progress carries over.
  'Fixed prepositional frame (single-word test)': 'complex-prep',
  'Adverb + preposition': 'adverb-prep',
  'Core use of a preposition': 'core-use',
  'Preposition contrast / meaning change': 'prep-contrast',
  'Preposition + gerund': 'prep-gerund',
  'Preposition + pronoun / clause syntax': 'clause-syntax',
  'Sentence transformation pattern': 'transformation',
  'Zero / redundant preposition': 'zero-prep',
  'Common error / confusable': 'error-confusable',
  'Partitive / N + of + N': 'partitive',
  'Phrasal verb (V + adverb particle)': 'phrasal-verb',
  'Prepositional verb (V + prep, inseparable)': 'prepositional-verb',
  'Phrasal-prepositional verb (V + particle + prep)': 'phrasal-prepositional-verb',
};

export const CATEGORY_LABEL: Record<CategoryId, string> = {
  'verb-prep': 'Verb + preposition',
  'adj-prep': 'Adjective + preposition',
  'noun-prep': 'Noun + preposition',
  'verb-noun-prep': 'Verb + noun + preposition',
  'fixed-expression': 'Preposition + noun / fixed phrase',
  'complex-prep': 'Fixed prepositional frame',
  'adverb-prep': 'Adverb + preposition',
  'core-use': 'Core use of a preposition',
  'prep-contrast': 'Preposition contrast',
  'prep-gerund': 'Preposition + gerund',
  'clause-syntax': 'Pronoun / clause syntax',
  transformation: 'Sentence transformation',
  'zero-prep': 'Zero / redundant preposition',
  'error-confusable': 'Common error / confusable',
  partitive: 'Partitive (N + of + N)',
  'phrasal-verb': 'Phrasal verb (adverb particle)',
  'prepositional-verb': 'Prepositional verb',
  'phrasal-prepositional-verb': 'Phrasal-prepositional verb',
};

const PHRASAL_TOPIC: Partial<Record<CategoryId, Topic>> = {
  'phrasal-verb': 'phrasal-verb',
  'prepositional-verb': 'prepositional-verb',
  'phrasal-prepositional-verb': 'phrasal-prepositional-verb',
};

/** Category column (+ construction category for the three kinds of multi-word verb) -> topic. */
export function topicFor(category: string, cc: CategoryId): Topic | null {
  if (PHRASAL_TOPIC[cc]) return PHRASAL_TOPIC[cc]!;
  if (category === 'Preposition') return 'preposition';
  if (category === 'Collocation') return 'collocation';
  if (category === 'Sentence construction') return 'sentence-construction';
  // A "Phrasal Verb" row filed under a non-verb class (none today) is still a preposition item.
  if (category === 'Phrasal Verb') return 'preposition';
  return null;
}

const DIFFICULTY: Record<string, Difficulty> = { Easy: 1, Intermediate: 2, Advanced: 3 };

const RELEVANCE: Record<string, ExamRelevance> = {
  'ICSE syllabus relevance (topic-level: prepositions)': 'icse-exam-pattern',
  'ICSE exam relevance (topic-level: phrasal/prepositional verbs)': 'icse-exam-pattern',
  'ICSE exam relevance (topic-level: sentence transformation)': 'icse-exam-pattern',
  'General English usage': 'high-frequency',
  'Supplementary material': 'supplementary',
};

const VERIFIED = 'Verified';
const REQUIRES_REVIEW = 'Requires Review';

/** v1 of the app used these ids for entries that no longer exist; a PSF series must not reuse them. */
const SERIES_ALIAS: Record<string, string> = { P: 'PN' };

/** "PCPV-A0198" -> "A-0198" (the id learner progress is stored under). */
export function internalId(workbookId: string): string | null {
  const m = /^PCPV-([A-Z])(\d{4})$/.exec(workbookId.trim());
  return m ? `${SERIES_ALIAS[m[1]!] ?? m[1]}-${m[2]}` : null;
}

/** Accepts "PCPV-A0198", "A0198" or "A-0198" (as written in the authored question file). */
export function internalIdLoose(ref: string): string | null {
  const m = /^(?:PCPV-)?([A-Z])-?(\d{4})$/.exec(ref.trim());
  return m ? `${SERIES_ALIAS[m[1]!] ?? m[1]}-${m[2]}` : null;
}

const DASH = /^[—–-]\s*$/;
/** Empty and "—" cells both mean "no value". */
export const opt = (s: string | undefined): string | null => {
  const t = cleanText(s ?? '');
  return !t || DASH.test(t) ? null : t;
};

const NOTE_KEYS = {
  Register: 'register',
  Distinction: 'distinction',
  Note: 'note',
  'Related patterns (source; not necessarily interchangeable)': 'related',
  'See also': 'seeAlso',
  'Source flag': 'sourceFlag',
  'QA flag': 'qaFlag',
  'Scope note': 'scope',
  Structure: 'structure',
  'Merged duplicate': 'merged',
  'Collocation strength (source)': 'strength',
  'One-word test items (blank one preposition only, never the whole phrase)': 'testItems',
} as const;
type NoteKey = (typeof NOTE_KEYS)[keyof typeof NOTE_KEYS];

/** Splits the "Usage Notes" column ("Register: Formal • Distinction: …") into its labelled parts. */
export function parseUsageNotes(text: string): { parts: Partial<Record<NoteKey, string>>; unknown: string[] } {
  const parts: Partial<Record<NoteKey, string>> = {};
  const unknown: string[] = [];
  for (const piece of text.split(/\s+•\s+/).map(cleanText).filter(Boolean)) {
    const key = (Object.keys(NOTE_KEYS) as (keyof typeof NOTE_KEYS)[]).find((k) => piece.startsWith(`${k}:`));
    if (!key) {
      unknown.push(piece);
      continue;
    }
    const k = NOTE_KEYS[key];
    const value = cleanText(piece.slice(key.length + 1));
    parts[k] = parts[k] ? `${parts[k]} ${value}` : value;
  }
  return { parts, unknown };
}

/** "Preposition alternants in pattern: of / about; at / in" -> [["of","about"],["at","in"]]. */
export function parseAcceptedVariants(text: string): { slots: string[][]; other: string | null } {
  const t = cleanText(text);
  const m = /^Preposition alternants in pattern:\s*(.+)$/i.exec(t);
  if (!m) return { slots: [], other: t || null };
  const slots = m[1]!.split(';').map((g) => g.split('/').map((w) => w.trim().toLowerCase()).filter(Boolean)).filter((g) => g.length > 1);
  return { slots, other: null };
}

/** Incorrect forms, split on " / " and ";" outside parentheses. */
export function errorVariants(commonError: string | null): string[] {
  if (!commonError) return [];
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < commonError.length; i++) {
    const ch = commonError[i]!;
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (commonError.startsWith(' / ', i) || ch === ';')) {
      out.push(cur.trim());
      cur = '';
      if (ch !== ';') i += 2;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

/**
 * The prepositional words a row lists in its Main and Secondary columns, lower-cased:
 * "to / with" -> [to, with]; "from … of" -> [from, of]; "Ø (no preposition)" and
 * "(any preposition)" -> []. Multiword members ("out of", "in spite of") stay whole.
 */
export function memberWords(main: string, secondary: string): string[] {
  const out: string[] = [];
  for (const cell of [main, secondary]) {
    for (const part of cell.split(/\s*\/\s*/)) {
      const t = cleanText(part.replace(/\([^)]*\)/g, ' ')).toLowerCase();
      if (!t || t.startsWith('ø')) continue;
      for (const piece of t.split(/\s*…\s*/)) {
        const w = piece.trim();
        if (w && /^[a-z' -]+$/.test(w) && !out.includes(w)) out.push(w);
      }
    }
  }
  return out;
}

/** Tags worth showing; the workbook's class:/prep:/ex: tags repeat other columns. */
const TAG_NOISE = /^(class|prep|ex):|^has-error-note$/;

export interface PsfRow {
  entry: Entry;
  /** Alternant groups from the Accepted Variants column. */
  alternants: string[][];
  /** Prepositional words from the Main / Secondary columns. */
  members: string[];
  /** Ready-made one-word blanks from Usage Notes ("One-word test items"): each blanks ONE word of a fixed frame. */
  testItems: TestItem[];
}

export interface TestItem {
  /** The sentence with the tested word as "___". */
  sentence: string;
  answer: string;
  /** Further words the workbook accepts in the same blank ("('in' also accepted)"). */
  alsoAccepted: string[];
}

/** '"Who's ____ charge of the project?" → in | "… ____ …" → of (\'at\' also accepted)' -> items. */
export function parseTestItems(text: string | undefined): { items: TestItem[]; errors: string[] } {
  const items: TestItem[] = [];
  const errors: string[] = [];
  if (!text) return { items, errors };
  for (const piece of text.split(/\s+\|\s+/)) {
    const m = /^\s*["“](.+)["”]\s*→\s*([a-z]+)\s*(?:\(((?:'[a-z]+'(?:,\s*|\s+or\s+)?)+)\s+also accepted\))?\s*$/.exec(piece);
    if (!m || (m[1]!.match(/_{3,}/g) ?? []).length !== 1) {
      errors.push(`one-word test item not understood: ${piece}`);
      continue;
    }
    items.push({ sentence: cleanText(m[1]!.replace(/_{3,}/, '___')), answer: m[2]!, alsoAccepted: [...(m[3] ?? '').matchAll(/'([a-z]+)'/g)].map((x) => x[1]!) });
  }
  return { items, errors };
}

export interface PsfWorkbook {
  rows: PsfRow[];
  retired: RetiredEntry[];
  /** Figures read from PSF_INDEX (cached formula values), used as an independent cross-check. */
  indexCounts: Record<string, number>;
  sheetRows: Record<string, number>;
  errors: string[];
}

const SOURCE_REF = /([A-L] [^!;]+)!row (\d+) \(([A-L]-\d{4})\)/g;
/** The workbook the pre-PSF rows were first taken from (provenance only; not read by the app). */
export const ORIGINAL_XLSX = 'English_Usage_Database_Final.xlsx';

export function readPsfWorkbook(sheets: Sheet[]): PsfWorkbook {
  const byName = new Map(sheets.map((s) => [s.name, s]));
  const master = byName.get(MASTER_SHEET);
  if (!master) throw new Error(`workbook is missing the ${MASTER_SHEET} sheet`);
  const head = (master.rows[0]?.cells ?? []).map((c) => cleanText(c));
  PSF_COLUMNS.forEach((c, i) => {
    if (head[i] !== c) throw new Error(`${MASTER_SHEET}: column ${i + 1} is "${head[i] ?? ''}", expected "${c}"`);
  });
  const at = new Map<Column, number>(PSF_COLUMNS.map((c, i) => [c, i]));
  const errors: string[] = [];
  const rows: PsfRow[] = [];
  const seen = new Set<string>();

  for (const r of master.rows.slice(1)) {
    const c = (name: Column) => cleanText(r.cells[at.get(name)!] ?? '');
    const where = `${MASTER_SHEET} row ${r.rowNumber}`;
    const workbookId = c('ID');
    const id = internalId(workbookId);
    if (!id) {
      errors.push(`${where}: ID "${workbookId}" is not in the PCPV-X0000 format`);
      continue;
    }
    if (seen.has(id)) {
      errors.push(`${where}: duplicate ID ${workbookId}`);
      continue;
    }
    seen.add(id);
    const category = CONSTRUCTION_CATEGORY[c('Construction Category')];
    const topic = category ? topicFor(c('Category'), category) : null;
    const difficulty = DIFFICULTY[c('Difficulty')];
    const examRelevance = RELEVANCE[c('ICSE Relevance')];
    const priority = c('Exam Priority');
    const status = c('Verification Status');
    // A row with an unknown label is reported and stops the import: nothing is dropped silently.
    if (!category) errors.push(`${where}: unknown construction category "${c('Construction Category')}"`);
    if (!topic) errors.push(`${where}: unknown category "${c('Category')}"`);
    if (!difficulty) errors.push(`${where}: unknown difficulty "${c('Difficulty')}"`);
    if (!examRelevance) errors.push(`${where}: unknown ICSE relevance "${c('ICSE Relevance')}"`);
    if (!['High', 'Medium', 'Low'].includes(priority)) errors.push(`${where}: unknown exam priority "${priority}"`);
    for (const name of ['Construction', 'Grammatical Pattern', 'Example Sentence 1', 'Meaning and Grammatical Application', 'Main Prepositional Word', 'Word Function', 'Verification Status', 'Source'] as const) {
      if (!c(name)) errors.push(`${where}: required field ${name} is empty`);
    }
    if (!category || !topic || !difficulty || !examRelevance) continue;

    const { parts, unknown } = parseUsageNotes(c('Usage Notes'));
    const variants = parseAcceptedVariants(c('Accepted Variants'));
    const tagList = c('Tags').split(';').map((t) => t.trim()).filter(Boolean);
    const registerTag = tagList.find((t) => t.startsWith('register:'))?.slice(9);
    const tags = tagList.filter((t) => !TAG_NOISE.test(t)).map((t) => t.replace(/^register:/, '')).sort();
    const separable = (['separable', 'inseparable', 'intransitive'] as const).find((t) => tagList.includes(t)) ?? null;
    const relatedCell = c('Related Constructions');
    const seeAlso = `${parts.seeAlso ?? ''}; ${/See also:\s*(.+)$/.exec(relatedCell)?.[1] ?? ''}`;
    const related = [...new Set(seeAlso.split(/[,;]\s*/).map((s) => internalId(s.trim())).filter((x): x is string => !!x && x !== id))];
    const relatedText = opt(relatedCell.replace(/;?\s*See also:.*$/, ''));
    const verification: Verification = status === VERIFIED ? 'established' : status === REQUIRES_REVIEW && /usage varies/i.test(parts.sourceFlag ?? '') ? 'usage-varies' : status === REQUIRES_REVIEW ? 'established' : 'unverified';
    const reviewFlags = [
      parts.qaFlag && `QA flag (workbook): ${parts.qaFlag}`,
      verification === 'usage-varies' && 'usage varies: read notes before treating as a rule',
      tagList.includes('review-caveat') && 'restored from the review sheet: see the caveat in the notes',
    ].filter((x): x is string => !!x);
    const tests = parseTestItems(parts.testItems);
    for (const x of tests.errors) errors.push(`${where}: ${x}`);
    const notes = [parts.note, parts.strength && `Strength: ${parts.strength}`, parts.scope && `Scope: ${parts.scope}`, parts.merged, ...unknown].filter(Boolean).join(' · ') || null;
    const refs = [...c('Source').matchAll(SOURCE_REF)].map((m) => ({ sheet: m[1]!, row: Number(m[2]), originalId: m[3]! }));
    const source: SourceRef[] = [
      { file: SOURCE_XLSX, sheet: MASTER_SHEET, row: r.rowNumber, originalId: workbookId },
      ...refs.map((x) => ({ file: ORIGINAL_XLSX, sheet: x.sheet, row: x.row, originalId: x.originalId })),
    ];
    const key = c('Prepositional Words (search key)');
    const structure = parts.structure ? `${c('Grammatical Pattern')} · ${parts.structure.replace(/;\s*/, ' · ')}` : c('Grammatical Pattern');

    rows.push({
      alternants: variants.slots,
      members: memberWords(c('Main Prepositional Word'), c('Secondary Prepositional Word(s)')),
      testItems: tests.items,
      entry: {
        id,
        workbookId,
        section: workbookId.slice(5, 6),
        category,
        categoryLabel: CATEGORY_LABEL[category],
        topics: [topic],
        headword: c('Headword'),
        term: c('Construction'),
        structure,
        meaning: c('Meaning and Grammatical Application'),
        examples: [c('Example Sentence 1'), c('Example Sentence 2')].flatMap((x) => x.split(/\s+\|\s+/)).map(cleanText).filter((x) => !!opt(x)),
        mainWord: c('Main Prepositional Word'),
        secondaryWords: c('Secondary Prepositional Word(s)'),
        wordFunction: c('Word Function'),
        register: parts.register ?? (registerTag ? registerTag[0]!.toUpperCase() + registerTag.slice(1) : 'Neutral'),
        alternatives: [relatedText ?? parts.related, variants.other && `Accepted variant: ${variants.other}`].filter(Boolean).join(' · ') || null,
        distinction: parts.distinction ?? opt(c('Commonly Confused Alternatives')),
        commonErrors: errorVariants(opt(c('Common Errors (incorrect forms)'))),
        notes,
        precededBy: opt(c('Commonly Preceded By')),
        followedBy: opt(c('Commonly Followed By')),
        questionType: c('ICSE Question Type'),
        examPriority: priority as ExamPriority,
        origin: c('Entry Origin'),
        related,
        verification,
        verificationNote: status,
        difficulty,
        examRelevance,
        tags,
        particles: key.split('|').map((w) => w.trim().toLowerCase()).filter(Boolean),
        separable,
        source,
        reviewFlags,
        subcategory: c('Original Subcategory'),
        held: null,
      },
    });
  }

  // Rows of earlier databases that are still out of scope (so archived progress keeps a label).
  const activeIds = new Set(rows.map((x) => x.entry.id));
  const retired: RetiredEntry[] = [];
  const audit = byName.get('CLASSIFICATION_AUDIT');
  if (audit) {
    const a = new Map((audit.rows[0]?.cells ?? []).map((cell, i) => [cleanText(cell), i]));
    const col = (cells: string[], name: string) => cleanText(cells[a.get(name) ?? -1] ?? '');
    for (const r of audit.rows.slice(1)) {
      const originalId = col(r.cells, 'Original ID');
      if (!/^[A-L]-\d{4}$/.test(originalId) || activeIds.has(originalId)) continue;
      const disposition = col(r.cells, 'Disposition');
      const merged = /^Merged into (PCPV-[A-Z]\d{4})$/.exec(disposition);
      const mergedInto = merged ? internalId(merged[1]!) : null;
      retired.push({
        id: originalId,
        term: col(r.cells, 'Original Expression'),
        categoryLabel: col(r.cells, 'Original Category'),
        disposition: merged ? 'merged' : disposition === 'Review' ? 'review' : 'excluded',
        reason: col(r.cells, 'Decision Reason'),
        mergedInto: mergedInto && activeIds.has(mergedInto) ? mergedInto : null,
      });
    }
  }
  retired.sort((x, y) => x.id.localeCompare(y.id));

  // PSF_INDEX: label in column A, cached value in column B.
  const indexCounts: Record<string, number> = {};
  for (const r of byName.get('PSF_INDEX')?.rows ?? []) {
    const label = cleanText(r.cells[0] ?? '');
    const value = Number(r.cells[1]);
    if (label && r.cells[1] !== '' && r.cells[1] !== undefined && Number.isFinite(value) && !(label in indexCounts)) indexCounts[label] = value;
  }
  if (Object.keys(indexCounts).length) {
    const expect = (label: string, actual: number) => {
      if (indexCounts[label] === undefined) errors.push(`PSF_INDEX: "${label}" not found`);
      else if (indexCounts[label] !== actual) errors.push(`PSF_INDEX: "${label}" is ${indexCounts[label]} but ${MASTER_SHEET} gives ${actual}`);
    };
    expect('Total entries', master.rows.length - 1);
    expect('Entries with a second example sentence', master.rows.slice(1).filter((r) => cleanText(r.cells[at.get('Example Sentence 2')!] ?? '') !== '').length);
    for (const [label, cat] of Object.entries(CONSTRUCTION_CATEGORY)) expect(label, rows.filter((x) => x.entry.category === cat).length);
  }
  const sheetRows = Object.fromEntries(sheets.map((s) => [s.name, Math.max(0, s.rows.length - 1)]));
  return { rows, retired, indexCounts, sheetRows, errors };
}
