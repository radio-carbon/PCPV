// Mode catalogue: one place that says what each mode is for.
//
// Since the PSF question bank every mode asks typed fill-in-the-blank questions; the modes
// differ in which applications they choose. Modes that existed only to offer another answer
// format (multiple choice, error-spotting options, self-rated recall, meaning matching) are
// retired: they stay in the catalogue, unlisted, so finished sessions keep their names.
import type { ModeId, QuestionFormat } from '../types.ts';

export const OBJECTIVE: QuestionFormat[] = ['blank-typed'];

export interface ModeDef {
  id: ModeId;
  code: string;
  title: string;
  purpose: string;
  formats: QuestionFormat[];
  defaultLength: number;
  configurableLength: boolean;
  /** Shown on the Practice screen. */
  listed: boolean;
}

const mode = (id: ModeId, code: string, title: string, purpose: string, defaultLength: number, configurableLength = true, listed = true): ModeDef => ({ id, code, title, purpose, formats: OBJECTIVE, defaultLength, configurableLength, listed });

export const MODES: Record<ModeId, ModeDef> = {
  standard: mode('standard', 'A', 'Standard Quiz', 'Exactly 10 blanks: due reviews, weak spots, new applications and mixed practice, balanced automatically.', 10, false),
  quick: mode('quick', 'B', 'Quick Practice', 'A short burst for spare minutes. Choose the length.', 5),
  topic: mode('topic', 'C', 'Topic Practice', 'Drill one topic, construction category or grammatical pattern.', 12),
  weakness: mode('weakness', 'D', 'Weakness Trainer', 'Applications you miss most often and unresolved errors.', 10),
  revision: mode('revision', 'E', 'Spaced Revision', 'Everything due or overdue today, most urgent first.', 20),
  coverage: mode('coverage', 'F', 'Coverage Run', 'Applications not yet tested on two different sentences, so every construction gets its second sentence.', 15),
  mixed: mode('mixed', 'G', 'Mixed Challenge', 'All categories, structures and difficulty levels interleaved.', 15),
  exam: mode('exam', 'H', 'Timed Exam', 'A timed, configurable assessment with marks and a results analysis. Custom-generated — not an official paper.', 20),
  notebook: mode('notebook', 'I', 'Mistake Notebook', 'Re-attempt the exact sentences you got wrong.', 15),
  mastery: mode('mastery', 'J', 'Mastery Challenge', 'Learned applications in sentences you have not answered correctly yet.', 10),
  learn: mode('learn', '—', 'Learn New Items', 'Study new constructions, then check each one.', 8, true, false),
  diagnostic: mode('diagnostic', '—', 'Diagnostic', 'A 20-question sample of the whole database to set your baseline.', 20, false, false),
  // Retired with the PSF question bank (kept for the history of finished sessions).
  fill: mode('fill', '—', 'Fill in the Blank', 'Retired: every mode is now typed fill-in-the-blank.', 12, true, false),
  mcq: mode('mcq', '—', 'Multiple Choice', 'Retired: replaced by typed fill-in-the-blank.', 12, true, false),
  recall: mode('recall', '—', 'Active Recall', 'Retired: replaced by typed fill-in-the-blank.', 15, true, false),
  error: mode('error', '—', 'Error Correction', 'Retired: replaced by typed fill-in-the-blank.', 10, true, false),
  sentence: mode('sentence', '—', 'Sentence Completion', 'Retired: every mode is now sentence completion.', 10, true, false),
  context: mode('context', '—', 'Contextual Application', 'Retired: replaced by typed fill-in-the-blank.', 10, true, false),
};

export const STANDARD_QUIZ_LENGTH = 10;
export const DIAGNOSTIC_LENGTH = 20;
