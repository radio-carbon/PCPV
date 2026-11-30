// Shared data model for the PCPV knowledge base, question bank and learner store.

/**
 * Learner-facing groups, from PSF_MASTER's Category and Construction Category columns:
 * prepositions & prepositional constructions, prepositional collocations, the three kinds of
 * multi-word verb (look up / look after / put up with) and sentence-construction patterns.
 */
export type Topic = 'preposition' | 'collocation' | 'phrasal-verb' | 'prepositional-verb' | 'phrasal-prepositional-verb' | 'sentence-construction';

/** Topic ids stored by earlier versions of the app (kept so old responses still type-check). */
export type LegacyTopic = 'usage';

/** Maps one-to-one onto PSF_MASTER's 18 "Construction Category" values. */
export type CategoryId =
  | 'verb-prep'
  | 'adj-prep'
  | 'noun-prep'
  | 'verb-noun-prep'
  | 'fixed-expression'
  | 'complex-prep'
  | 'adverb-prep'
  | 'core-use'
  | 'prep-contrast'
  | 'prep-gerund'
  | 'clause-syntax'
  | 'transformation'
  | 'zero-prep'
  | 'error-confusable'
  | 'partitive'
  | 'phrasal-verb'
  | 'prepositional-verb'
  | 'phrasal-prepositional-verb';

/** 1 = foundation (workbook: Easy), 2 = intermediate, 3 = advanced. */
export type Difficulty = 1 | 2 | 3;

/**
 * Relevance labels, taken from the workbook's "ICSE Relevance" column.
 * - icse-exam-pattern: ICSE syllabus / exam relevance at topic level. No individual entry is
 *   claimed to be prescribed.
 * - high-frequency: general English usage (informal register; valid but less likely in exams).
 * - supplementary: specialist register or a regional BrE/AmE distinction flagged as variable.
 */
export type ExamRelevance = 'icse-exam-pattern' | 'high-frequency' | 'supplementary';

/**
 * - established: the workbook's Verified rows.
 * - usage-varies: a Requires Review row whose source flag says usage varies.
 * - unverified: rows drafted or restored for the PSF expansion ("not yet checked against a
 *   dictionary"); the workbook's exact wording is kept in Entry.verificationNote.
 */
export type Verification = 'established' | 'usage-varies' | 'unverified';

export type ExamPriority = 'High' | 'Medium' | 'Low';

export interface SourceRef {
  file: string;
  sheet?: string;
  row?: number;
  /** Original source ID (workbook ID). */
  originalId: string;
}

/** One row of PSF_MASTER: a construction, or one distinct sense of a construction. */
export interface Entry {
  /** Internal id ("A-0002"); the workbook id ("PCPV-A0002") is source[0].originalId. */
  id: string;
  workbookId: string;
  section: string;
  category: CategoryId;
  categoryLabel: string;
  topics: Topic[];
  headword: string;
  /** The workbook's Construction column. */
  term: string;
  /** Grammatical Pattern. */
  structure: string;
  /** Meaning and Grammatical Application. */
  meaning: string;
  /** Example Sentence 1 and 2 (a cell holding "a | b" is split). */
  examples: string[];
  /** Main Prepositional Word, exactly as the workbook gives it. */
  mainWord: string;
  /** Secondary Prepositional Word(s). */
  secondaryWords: string;
  /** Preposition / Adverb particle / … / Zero preposition. */
  wordFunction: string;
  register: string;
  /** Related Constructions. */
  alternatives: string | null;
  /** Commonly Confused Alternatives (or the Distinction part of Usage Notes). */
  distinction: string | null;
  commonErrors: string[];
  notes: string | null;
  precededBy: string | null;
  followedBy: string | null;
  questionType: string;
  examPriority: ExamPriority;
  /** Entry Origin (Original / New (PSF expansion) / Restored …). */
  origin: string;
  related: string[];
  verification: Verification;
  verificationNote: string;
  difficulty: Difficulty;
  examRelevance: ExamRelevance;
  tags: string[];
  /** Every prepositional word of the row (the workbook's search key), in order. */
  particles: string[];
  /** Phrasal-verb grammar, from the workbook's tags. */
  separable: 'separable' | 'inseparable' | 'intransitive' | null;
  source: SourceRef[];
  /** Caveats the workbook records on the row (QA flags, review notes). */
  reviewFlags: string[];
  /** Original Subcategory (the pre-PSF label), where the row has one. */
  subcategory: string;
  /** Always null since PSF: every row of PSF_MASTER is active. Kept for stored data. */
  held: string | null;
}

/** An entry of an earlier database that is not in the active set any more. */
export interface RetiredEntry {
  id: string;
  term: string;
  categoryLabel: string;
  disposition: 'excluded' | 'review' | 'merged' | 'not-in-workbook';
  reason: string;
  /** Merged duplicates: the active entry that now carries this content. */
  mergedInto: string | null;
}

/** Where a bank question's sentence comes from. */
export type QuestionOrigin = 'database-example-1' | 'database-example-2' | 'database-test-item' | 'authored';

/**
 * One stored fill-in-the-blank question. Everything else a question shows (category,
 * explanation, difficulty, application) is taken from its entry when the question is built,
 * so a question can never drift away from the construction it tests.
 */
export interface BankQuestion {
  /** `${entryId}|blank-typed|${variant}`; variant is e1 / e2 (database example) or a<hash> (authored). */
  id: string;
  entryId: string;
  /** Sentence with the tested word(s) replaced by "___". */
  sentence: string;
  /** The word(s) removed, lower-cased; "—" when the construction takes no preposition. */
  answer: string;
  /** Every answer that is correct in this sentence (always includes `answer`). */
  accepted: string[];
  /** Real patterns of the same row that this sentence does not target: typed answers matching them are left unscored. */
  nearMiss: string[];
  /** Shown above the sentence where the sentence alone would not fix the answer (a gloss, or the sentence to rewrite). */
  cue?: string;
  origin: QuestionOrigin;
  /** Only questions that passed every automated check are stored, so this is always "verified". */
  status: 'verified';
}

export interface KnowledgeBase {
  schemaVersion: number;
  dataVersion: string;
  generatedFrom: string[];
  entries: Entry[];
  /** The fill-in-the-blank question bank: at least two verified questions per entry is the target. */
  questions: BankQuestion[];
  /** Entries of earlier database versions that are no longer active (for archived progress). */
  retired: RetiredEntry[];
}

// ---------- Questions ----------

/** Only "blank-typed" is generated since PSF; the others label answers stored by earlier versions. */
export type QuestionFormat =
  | 'blank-mcq'
  | 'blank-typed'
  | 'meaning-mcq'
  | 'term-mcq'
  | 'error-correction'
  | 'separability'
  | 'curated-mcq'
  | 'flashcard';

export interface Question {
  /** Question ID. */
  id: string;
  /** Original database entry ID (internal form) and the workbook's own ID. */
  entryId: string;
  workbookId: string;
  format: QuestionFormat;
  /** Construction category of the entry. */
  category: CategoryId;
  categoryLabel: string;
  /** The construction the question belongs to. */
  construction: string;
  /** Prepositional word / expression being tested. */
  target: string;
  instruction: string;
  /** Sentence with blank. */
  prompt: string;
  /** Optional line above the sentence (gloss or sentence to rewrite). Never contains the answer. */
  context?: string;
  /** Every accepted normalised answer. */
  accepted: string[];
  /** Real but non-target patterns; answers matching them are left ungraded. */
  nearMiss?: string[];
  /** Correct answer as displayed. */
  correctDisplay: string;
  explanation: string;
  /** Grammatical pattern shown with the feedback. */
  rule?: string;
  memory?: string;
  /** Context / application: the sense of the construction this sentence uses. */
  application: string;
  difficulty: Difficulty;
  topic: Topic;
  origin: QuestionOrigin;
  /** Question-generation status. */
  status: 'verified';
  /** Kept for stored data; every generated question is objective. */
  objective: boolean;
  /** Not produced since PSF (multiple-choice fields of earlier versions). */
  options?: string[];
  answerIndex?: number;
  alsoCorrect?: number[];
  distractorNotes?: Record<string, string>;
}

// ---------- Learner state ----------

export type MasteryState =
  | 'new'
  | 'learning'
  | 'reviewing'
  | 'provisional'
  | 'mastered'
  | 'attention';

export interface ReviewRecord {
  entryId: string;
  /** Successful objective reviews in a row (SM-2 "n"). */
  reps: number;
  successes: number;
  failures: number;
  lapses: number;
  ease: number;
  intervalDays: number;
  lastReviewed: number | null;
  due: number | null;
  /** Most recent results, newest last, max 10. */
  history: { t: number; ok: boolean; format: QuestionFormat; q?: string }[];
  /** Distinct objective formats answered correctly (earlier versions; no longer used for mastery). */
  formatsCorrect: QuestionFormat[];
  /** Distinct bank questions answered (graded) for this application. Absent on pre-PSF records. */
  questionsSeen?: string[];
  /** Distinct bank questions answered correctly: the "valid questions completed" count. */
  questionsCorrect?: string[];
  /** Distinct local days with a correct objective answer. */
  successDays: string[];
  firstSeen: number;
  state: MasteryState;
}

export interface ResponseRecord {
  /** `${sessionId}:${index}` — makes recording an answer idempotent. */
  key: string;
  sessionId: string;
  questionId: string;
  entryId: string;
  format: QuestionFormat;
  /** Topic at the time of answering; active statistics re-derive it from the current entry. */
  topic: Topic | LegacyTopic;
  difficulty: Difficulty;
  correct: boolean;
  /** Self-graded flashcard rating, if any. */
  grade?: number;
  /** A real-but-non-target answer: stored, but excluded from scoring and scheduling. */
  ungraded?: boolean;
  /** Voided after the learner reported the question as faulty. */
  voided?: boolean;
  given: string;
  expected: string;
  t: number;
  ms: number;
}

export type ModeId =
  | 'standard'
  | 'quick'
  | 'topic'
  | 'weakness'
  | 'revision'
  | 'coverage'
  | 'fill'
  | 'mcq'
  | 'recall'
  | 'error'
  | 'sentence'
  | 'context'
  | 'mixed'
  | 'exam'
  | 'notebook'
  | 'mastery'
  | 'learn'
  | 'diagnostic';

export interface SessionRecord {
  id: string;
  mode: ModeId;
  startedAt: number;
  finishedAt: number | null;
  questionIds: string[];
  answered: number;
  correct: number;
  seed: number;
  /** Per-question outcome so an interrupted session can resume exactly. */
  results: (null | { verdict: 'correct' | 'incorrect' | 'ungraded'; given: string })[];
  /** Exam only: time limit in minutes. */
  minutes?: number;
  feedback: 'immediate' | 'end';
  config?: Record<string, unknown>;
}

export interface MistakeRecord {
  id: string; // questionId
  entryId: string;
  questionId: string;
  prompt: string;
  given: string;
  expected: string;
  explanation: string;
  firstMissed: number;
  lastMissed: number;
  misses: number;
  /** Correct answers on this entry since the last miss. */
  correctSince: number;
  /** Whether one of those correct answers came on a later day than the miss. */
  laterDayCorrect: boolean;
  resolved: boolean;
  resolvedAt: number | null;
}

export interface Settings {
  planDays: 50 | 75 | 100;
  planStart: string; // YYYY-MM-DD
  minutesPerDay: number;
  feedback: 'immediate' | 'end';
  newPerDayOverride: number | null;
  includeSupplementary: boolean;
  diagnosticDone: boolean;
  onboarded: boolean;
  quickLength: number;
  masteryMinSessions: number;
  masteryMinFormats: number;
  masteryMinIntervalDays: number;
  reducedMotion: 'system' | 'on' | 'off';
  flaggedQuestions: string[];
  /** Per-topic accuracy from the diagnostic (0-1). */
  topicBaseline: Partial<Record<Topic, number>>;
}

/** Progress for entries that left the active database; kept, never counted in active statistics. */
export interface ArchiveRecord {
  /** `review:<entryId>`, `mistake:<id>` or `backup:<iso time>`. */
  key: string;
  kind: 'review' | 'mistake' | 'backup';
  entryId?: string;
  archivedAt: number;
  reason: string;
  fromDataVersion: string;
  toDataVersion: string;
  review?: ReviewRecord;
  mistake?: MistakeRecord;
  /** kind 'backup': the full learner stores as they were before a database migration. */
  stores?: unknown;
}

export interface MigrationLogEntry {
  at: number;
  fromDataVersion: string | null;
  toDataVersion: string;
  activeEntries: number;
  archivedReviews: number;
  archivedMistakes: number;
  restoredReviews: number;
  restoredMistakes: number;
  /** Review records carried to the entry a duplicate was merged into. */
  carried: { from: string; to: string }[];
  backupKey: string | null;
}

export interface DayRecord {
  day: string; // YYYY-MM-DD
  answered: number;
  correct: number;
  newLearned: number;
  minutes: number;
}
