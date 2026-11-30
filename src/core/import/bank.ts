// The fill-in-the-blank question bank.
//
// Every question belongs to exactly one PSF_MASTER row and comes from one of two places:
//   1. the row's own Example Sentence 1 / 2, when the tested word can be located without
//      doubt (database-example-1 / -2);
//   2. the row's "One-word test items" (Usage Notes), which blank ONE word of a fixed frame
//      ("in front ___ the house" -> of) (database-test-item);
//   3. data/psf-questions.tsv, hand-written sentences keyed by the row's ID (authored),
//      which supply the second sentence the workbook lacks for most rows and replace
//      examples that are fragments, ambiguous as a blank, or rejected on review.
// Since the PCPV_DATABASE migration (2026-11-19) every blank tests exactly ONE word that is a
// preposition or particle: no multi-word answers, no "no preposition" blanks, no answers that
// are not prepositions, and no cue or hint shown before the learner answers.
// A question is stored only if it passes every check in verify(); coverage counts rows with
// at least two stored questions.
import type { BankQuestion, CategoryId } from '../types.ts';
import { cleanText, contentWords, hash, isParticle, isPrep, jaccard, normalizeAnswer, tokenize, wordForms } from '../lang.ts';
import { MIN_QUESTIONS, NO_PREP } from '../engine/questions.ts';
import { internalIdLoose, type PsfRow } from './psf.ts';

export const FORMAT = 'blank-typed';

/** A transformation's source sentence ("Rewrite using 'too': …") is the task, not a hint. */
export const TASK_CUE = /^(Rewrite|Combine|Change|Begin|Transform)\b/;
/** Open spellings of one-word prepositions, accepted as the same word. */
const SPELLING_VARIANT = new Set(['on to']);

/** Spelling pairs that are interchangeable everywhere, so both are always accepted. */
const ALWAYS_EQUIVALENT: Record<string, string[]> = {
  till: ['until'], until: ['till'], round: ['around'], around: ['round'], towards: ['toward'], toward: ['towards'],
  among: ['amongst'], amongst: ['among'], onto: ['on to'], 'on to': ['onto'],
};

type Tok = { word: string; start: number; end: number };

/** Classes whose rows contrast a preposition with its absence, so a blank may need no word. */
const ZERO_OK = new Set<CategoryId>(['zero-prep', 'error-confusable', 'prep-contrast', 'clause-syntax', 'prep-gerund', 'transformation']);
const ALTERNATIVE_PATTERNS = new Set<CategoryId>(['verb-prep', 'adj-prep', 'noun-prep', 'verb-noun-prep', 'prepositional-verb', 'phrasal-verb']);

const isPrepLike = (w: string) => isPrep(w) || isParticle(w) || ['as', 'than', 'but', 'plus', 'minus', 'times', 'toward', 'amongst', 'ahead', 'aback', 'forth', 'concerning', 'regarding', 'considering', 'including', 'barring', 'pending', 'amidst', 'per', 'via', 'despite', 'except', 'near', 'opposite', 'unlike', 'inside', 'outside', 'amid', 'underneath', 'alongside', 'throughout', 'notwithstanding'].includes(w);

/** A database example can be a question only if it is one complete, plain sentence. */
export function isCompleteSentence(s: string): boolean {
  return /^["'‘“(]?[A-Z0-9]/.test(s) && /[.!?]["'’”)]?$/.test(s) && !/→|\(|\)|\w\/\w|…|\|/.test(s) && s.split(/\s+/).length >= 3;
}

function matchSeq(toks: Tok[], at: number, words: string[]): boolean {
  return words.every((w, k) => toks[at + k]?.word === w);
}

function headwordStarts(toks: Tok[], headword: string): number[] {
  const out: number[] = [];
  for (const variant of headword.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/\s*\/\s*|;/)) {
    const words = variant.trim().split(/\s+/).filter((w) => /^[a-z'-]+$/.test(w));
    if (!words[0]) continue;
    const forms = wordForms(words[0]);
    toks.forEach((t, i) => {
      if (forms.has(t.word) && !out.includes(i)) out.push(i);
    });
  }
  return out.sort((a, b) => a - b);
}

const PLACEHOLDER = /^(sb|sth|sb\/sth|sth\/sb|sb's|sth's|oneself|one's|obj|doing|do|somebody|something|\+|…|etc\.?)$/i;

/** "break up with sb" -> [up, with]; "put sb up to sth" -> [up, to] (the particle phrase after the verb). */
function particlePhrase(term: string): string[] {
  const first = cleanText(term.replace(/\(([^)]*)\)/g, (_, inner: string) => (inner.split(/\s+/).every((w) => isPrepLike(w)) ? inner : ' ')).split(/\s+\/\s+|;/)[0] ?? '');
  const out: string[] = [];
  for (const w of first.toLowerCase().split(/\s+/).slice(1)) {
    if (PLACEHOLDER.test(w)) continue;
    if (!isPrepLike(w)) break;
    out.push(w);
  }
  return out;
}

/** "at dawn / daybreak / noon" -> ["at dawn", "at daybreak", "at noon"]; optional "(for)" gives both readings. */
function phraseVariants(term: string, lead: string): string[][] {
  const out: string[][] = [];
  const add = (text: string) => {
    const words = cleanText(text).toLowerCase().split(/\s+/).filter((w) => /^[a-z'’-]+$/.test(w));
    if (words.length && !out.some((o) => o.join(' ') === words.join(' '))) out.push(words);
  };
  for (const part of term.split(/\s+\/\s+|;/)) {
    const bare = part.replace(/\([^)]*\)/g, ' ');
    const full = part.replace(/[()]/g, ' ');
    for (const text of [bare, full]) {
      const first = cleanText(text).toLowerCase().split(/\s+/)[0] ?? '';
      add(isPrepLike(first) || !lead ? text : `${lead} ${text}`);
    }
  }
  return out;
}

export interface Located {
  from: number;
  to: number;
  answer: string;
}

/**
 * Finds the tested word(s) in a database example. Returns null whenever the position is not
 * certain; such rows get hand-written questions instead of a guess.
 */
export function locate(row: PsfRow, sentence: string): Located | null {
  const e = row.entry;
  const toks = tokenize(sentence) as Tok[];
  const members = [...row.members].sort((a, b) => b.split(' ').length - a.split(' ').length);
  const span = (from: number, len: number): Located => ({ from, to: from + len - 1, answer: toks.slice(from, from + len).map((t) => t.word).join(' ') });

  switch (e.category as CategoryId) {
    case 'verb-prep':
    case 'adj-prep':
    case 'noun-prep':
    case 'verb-noun-prep':
    case 'partitive':
    case 'prepositional-verb':
    case 'phrasal-verb': {
      if (!e.headword || !members.length) return null;
      const hits: Located[] = [];
      for (const i of headwordStarts(toks, e.headword)) {
        for (let j = i + 1; j < Math.min(toks.length, i + 7); j++) {
          const m = members.find((mem) => matchSeq(toks, j, mem.split(' ')));
          if (m) {
            hits.push(span(j, m.split(' ').length));
            break;
          }
        }
      }
      // Two headword matches pointing at different words: not certain.
      const distinct = new Set(hits.map((h) => h.from));
      return distinct.size === 1 ? hits[0]! : null;
    }
    case 'phrasal-prepositional-verb': {
      const phrase = particlePhrase(e.term);
      if (phrase.length < 2 || !e.headword) return null;
      for (const i of headwordStarts(toks, e.headword)) {
        for (let j = i + 1; j < Math.min(toks.length, i + 4); j++) if (matchSeq(toks, j, phrase)) return span(j, phrase.length);
      }
      return null;
    }
    case 'fixed-expression':
    case 'complex-prep':
    case 'adverb-prep': {
      const lead = members[members.length - 1]?.split(' ')[0] ?? '';
      const main = cleanText(e.mainWord.split('/')[0]!.replace(/\([^)]*\)/g, ' ')).toLowerCase();
      const phrases = e.category === 'fixed-expression' ? phraseVariants(e.term, isPrepLike(main.split(' ')[0] ?? '') ? main.split(/\s*…\s*/)[0]! : lead) : [...phraseVariants(e.term.replace(/\b(sb|sth|sb\/sth)\b.*$/, ''), ''), main.split(/\s+/).filter((w) => w !== '…')];
      const found: Located[] = [];
      for (const p of phrases.sort((a, b) => b.length - a.length)) {
        if (p.length < 2) continue;
        for (let i = 0; i + p.length <= toks.length; i++) {
          if (!matchSeq(toks, i, p)) continue;
          // A phrase beginning with a prepositional word is tested on that word ("___ dawn",
          // "___ view of"); otherwise on its final preposition ("ahead ___").
          if (isPrepLike(p[0]!)) found.push(span(i, 1));
          else if (isPrepLike(p[p.length - 1]!)) found.push(span(i + p.length - 1, 1));
        }
        if (found.length) break;
      }
      return found.length === 1 ? found[0]! : null;
    }
    case 'core-use': {
      if (members.length !== 1) return null;
      const m = members[0]!.split(' ');
      const hits = toks.map((_, i) => i).filter((i) => matchSeq(toks, i, m));
      return hits.length === 1 ? span(hits[0]!, m.length) : null;
    }
    default:
      // Contrasts, zero-preposition rows, gerund / clause syntax and transformations need a
      // sentence written for the blank; their examples are minimal pairs or rewrites.
      return null;
  }
}

const blankOut = (sentence: string, toks: Tok[], from: number, to: number) => cleanText(`${sentence.slice(0, toks[from]!.start)}___${sentence.slice(toks[to]!.end)}`);

/** Words in a row's own lists that could also be typed; never scored as wrong unless the question says so. */
function acceptedFor(row: PsfRow, answer: string): string[] {
  const out = [answer, ...(ALWAYS_EQUIVALENT[answer] ?? [])];
  for (const group of [...row.alternants, ...slotGroups(row.entry.term)]) if (group.includes(answer)) for (const w of group) if (!out.includes(w)) out.push(w);
  return out;
}

/**
 * Alternants the workbook writes in one slot of the construction: "alarmed at/by sth" ->
 * [[at, by]]. Words separated by " / " ("vexed with sb / at sth") are different patterns
 * and are not grouped.
 */
export function slotGroups(term: string): string[][] {
  const out: string[][] = [];
  for (const tok of term.toLowerCase().replace(/[()]/g, ' ').split(/\s+/)) {
    const parts = tok.split('/');
    if (parts.length > 1 && parts.every((p) => isPrepLike(p))) out.push(parts);
  }
  return out;
}

export interface Candidate extends BankQuestion {
  /** The full sentence (blank filled), used for the checks. */
  full: string;
  /** Authored with [!word]: the row tests the word the preposition governs, so the answer is deliberately not a preposition. */
  governed?: boolean;
}

export interface Rejection {
  entryId: string;
  id: string;
  origin: BankQuestion['origin'];
  sentence: string;
  reason: string;
}

/** Questions cut from the row's own example sentences. */
export function fromExamples(row: PsfRow, extraNearMiss: string[] = []): { questions: Candidate[]; skipped: Rejection[] } {
  const e = row.entry;
  const questions: Candidate[] = [];
  const skipped: Rejection[] = [];
  e.examples.slice(0, 2).forEach((ex, i) => {
    const origin = i === 0 ? 'database-example-1' : 'database-example-2';
    const id = `${e.id}|${FORMAT}|e${i + 1}`;
    const skip = (reason: string) => skipped.push({ entryId: e.id, id, origin, sentence: ex, reason });
    if (!isCompleteSentence(ex)) return skip('not a complete plain sentence (fragment, rewrite pair, or optional/alternative words)');
    const found = locate(row, ex);
    if (!found) return skip('the tested word could not be located with certainty');
    const toks = tokenize(ex) as Tok[];
    // A multi-word group ("up with", "out of") is never blanked whole: example 1 tests its last
    // word, example 2 its first, so the row is practised on each word in turn.
    const pick = found.to === found.from ? found.from : i === 0 ? found.to : found.from;
    const hit: Located = { from: pick, to: pick, answer: toks[pick]!.word };
    // An alternative of a different length ("as to" for "about") cannot fill a one-word blank: unscored, not wrong.
    const all = acceptedFor(row, hit.answer);
    const accepted = all.filter((a) => !a.includes(' ') || SPELLING_VARIANT.has(a));
    const tooLong = all.filter((a) => !accepted.includes(a));
    // Only where the row's other listed words are alternative patterns of the same headword
    // (impatient with / for); the words of one fixed phrase (in … of) are simply wrong in the other's place.
    const others = ALTERNATIVE_PATTERNS.has(e.category) ? row.members.filter((m) => !accepted.includes(m)) : [];
    questions.push({
      id,
      entryId: e.id,
      sentence: blankOut(ex, toks, hit.from, hit.to),
      answer: hit.answer,
      accepted,
      nearMiss: [...new Set([...others, ...tooLong, ...extraNearMiss.filter((w) => !accepted.includes(w))])].sort(),
      origin,
      status: 'verified',
      full: ex,
    });
  });
  return { questions, skipped };
}

/** Questions from the row's "One-word test items" (each blanks one word of a fixed frame). */
export function fromTestItems(row: PsfRow): Candidate[] {
  const e = row.entry;
  return row.testItems.map((t, i) => {
    const answer = normalizeAnswer(t.answer);
    const accepted = [...new Set([...acceptedFor(row, answer), ...t.alsoAccepted.map(normalizeAnswer)])];
    return {
      id: `${e.id}|${FORMAT}|t${i + 1}`,
      entryId: e.id,
      sentence: t.sentence,
      answer,
      accepted,
      nearMiss: [],
      origin: 'database-test-item' as const,
      status: 'verified' as const,
      full: t.sentence.replace('___', t.answer),
    };
  });
}

export interface AuthoredLine {
  line: number;
  entryId: string;
  text: string;
  cue?: string;
}

/**
 * data/psf-questions.tsv — one question per line:
 *   <ID> TAB <sentence with the answer in [brackets]> [TAB <cue>]
 * [of]            one answer
 * [on|upon]       first is the sentence's answer, the rest are also accepted
 * [to~with]       "with" is a real pattern of the row but not this sentence: left unscored
 * [Ø]             no preposition is needed (the learner types — or x)
 * [!me]           hand-approved answer that is not a preposition: the row tests the word a
 *                 preposition governs (pronoun case) or a noun idiom (ups and downs)
 * Lines starting with # and blank lines are ignored.
 */
export function parseAuthored(text: string): { lines: AuthoredLine[]; errors: string[] } {
  const lines: AuthoredLine[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim() || raw.startsWith('#')) return;
    const [ref, sentence, cue] = raw.split('\t');
    const entryId = internalIdLoose(ref ?? '');
    if (!entryId || !sentence) return void errors.push(`line ${i + 1}: expected "<ID><TAB><sentence>"`);
    lines.push({ line: i + 1, entryId, text: cleanText(sentence), cue: cue ? cleanText(cue) : undefined });
  });
  return { lines, errors };
}

export function fromAuthored(a: AuthoredLine): Candidate | string {
  const m = [...a.text.matchAll(/\[([^\]]*)\]/g)];
  if (m.length !== 1) return `line ${a.line}: needs exactly one [answer]`;
  const governed = m[0]![1]!.startsWith('!');
  const inner = m[0]![1]!.replace(/^!/, '');
  const [acceptPart, ...nearParts] = inner.split('~');
  const zero = /^\s*[Øø]\s*$/.test(acceptPart ?? '');
  // "Ø" among the alternatives ([in|Ø]) means the blank may also be left empty.
  const word = (w: string) => (/^\s*[Øø]\s*$/.test(w) ? NO_PREP : normalizeAnswer(w));
  const accepted = zero ? [NO_PREP] : (acceptPart ?? '').split('|').map(word).filter(Boolean);
  if (!accepted.length) return `line ${a.line}: empty answer`;
  const shown = zero ? '' : (acceptPart ?? '').split('|')[0]!.trim();
  const at = m[0]!.index!;
  const before = a.text.slice(0, at);
  const after = a.text.slice(at + m[0]![0].length);
  const sentence = cleanText(`${before}___${after}`);
  const full = cleanText(`${before}${shown}${after}`);
  return {
    id: `${a.entryId}|${FORMAT}|a${hash(normalizeAnswer(sentence)).toString(36)}`,
    entryId: a.entryId,
    sentence,
    answer: accepted[0]!,
    accepted,
    nearMiss: nearParts.map(word).filter(Boolean),
    ...(a.cue ? { cue: a.cue } : {}),
    origin: 'authored',
    status: 'verified',
    full,
    ...(governed ? { governed } : {}),
  };
}

const wordsOf = (s: string) => tokenize(s).map((t) => t.word);

/** Every reason a candidate cannot be stored (empty = verified). */
export function verify(q: Candidate, row: PsfRow, approved: ReadonlySet<string>): string[] {
  const e = row.entry;
  const problems: string[] = [];
  if ((q.sentence.match(/___/g) ?? []).length !== 1) problems.push('must contain exactly one blank');
  if (!/^["'‘“]?[A-Z0-9_]/.test(q.sentence)) problems.push('does not start like a sentence');
  if (!/[.!?]["'’”]?$/.test(q.sentence)) problems.push('does not end like a sentence');
  if (q.sentence.split(/\s+/).length < 4) problems.push('too short to give a context');
  if (/\w\/\w|\(|\)|→/.test(q.sentence)) problems.push('contains alternatives, brackets or a rewrite arrow');
  if (!q.accepted.includes(q.answer)) problems.push('answer missing from accepted answers');
  if (q.accepted.some((a) => a !== NO_PREP && a !== normalizeAnswer(a))) problems.push('accepted answers must be normalised');
  if (q.nearMiss.some((w) => q.accepted.includes(w))) problems.push('a near miss is also accepted');
  // One blank, one word: a multi-word expression is tested one constituent at a time.
  if (q.answer.includes(' ')) problems.push('multi-word answer: a blank must test one word of the expression');
  if (q.accepted.some((a) => a.includes(' ') && !SPELLING_VARIANT.has(a))) problems.push('a multi-word accepted answer cannot fill a one-word blank');
  // Every question must need a preposition (or particle) in the blank.
  if (q.answer === NO_PREP || q.accepted.includes(NO_PREP)) problems.push('no preposition is required in this blank');
  if (q.governed) problems.push('the answer is not a preposition or particle');
  // Nothing may hint at the answer before it is given. A transformation row keeps the sentence
  // to be rewritten: that is the task itself, not a clue.
  if (q.cue && !(e.category === 'transformation' && TASK_CUE.test(q.cue))) problems.push('a cue or hint would be shown before answering');
  const zero = q.answer === NO_PREP;
  if (zero) {
    // Only a row about an optional preposition ("(At) what time …?") may accept a word as well as none.
    if (q.accepted.length !== 1 && e.category !== 'zero-prep') problems.push('a no-preposition blank cannot have other answers');
    if (!ZERO_OK.has(e.category) && !/omitted|no preposition|Ø|optional|zero/i.test(`${e.mainWord} ${e.term} ${e.meaning}`) && !approved.has(q.id)) problems.push('no-preposition answer on a row that is not about omitting one');
  } else if (q.governed) {
    // Hand-approved in the question file: the row's point is a word that is not itself a
    // preposition (pronoun case after a preposition, the noun idiom "ups and downs").
    if (!q.accepted.every((w) => /^[a-z' -]+$/.test(w))) problems.push('approved answer must be plain words');
  } else {
    // The blank must test the row's prepositional construction, not some other word.
    const vocabulary = new Set([...e.particles, ...row.members.flatMap((m) => m.split(' ')), ...wordsOf(e.term), ...wordsOf(e.mainWord), ...wordsOf(e.secondaryWords)]);
    // Rows about syntax ("any preposition") are tested with whichever preposition the sentence needs.
    const anyPrep = /any preposition|various|verb's own/i.test(e.mainWord);
    for (const a of q.accepted) {
      if (a === NO_PREP) continue;
      const ws = a.split(' ');
      if (!ws.some((w) => isPrepLike(w)) && !row.members.includes(a) && !approved.has(q.id)) problems.push(`answer "${a}" contains no prepositional word`);
      else if (a === q.answer && !anyPrep && !ws.every((w) => vocabulary.has(w)) && !approved.has(q.id)) problems.push(`answer "${a}" is not among the row's prepositional words`);
    }
  }
  if (q.cue) {
    const cueWords = new Set(wordsOf(q.cue));
    // A cue may use a short preposition in passing, but must never spell out a multiword answer or a particle answer.
    if (!zero && q.accepted.some((a) => a.includes(' ') && normalizeAnswer(q.cue!).includes(a))) problems.push('cue contains the answer');
    if (!zero && (e.category === 'phrasal-verb' || e.category === 'phrasal-prepositional-verb') && q.answer.split(' ').some((w) => cueWords.has(w) && !['to', 'of'].includes(w))) problems.push('cue contains the particle being tested');
  }
  return problems;
}

/** Same sentence with a name or noun swapped does not count as a second question. */
export function tooSimilar(a: Candidate, b: Candidate): boolean {
  const wa = contentWords(a.full);
  const wb = contentWords(b.full);
  return normalizeAnswer(a.sentence) === normalizeAnswer(b.sentence) || jaccard(wa, wb) >= 0.6;
}

export interface CoverageRow {
  entryId: string;
  workbookId: string;
  term: string;
  category: CategoryId;
  questions: number;
  fromExamples: number;
  authored: number;
  /** Listed prepositional words of the row that no question tests (informational). */
  untestedMembers: string[];
}

export interface BankReport {
  /** Applications with at least one question (rows with none are reference-only). */
  totalApplications: number;
  /** Rows left with no question at all: kept in the Explorer, held out of practice. */
  referenceOnly: CoverageRow[];
  covered: number;
  coveragePercent: number;
  incomplete: CoverageRow[];
  questions: number;
  byOrigin: Record<string, number>;
  byCategory: Record<string, { applications: number; covered: number; questions: number }>;
  multiword: number;
  zeroPreposition: number;
  withCue: number;
  withAlternatives: number;
  rejected: Rejection[];
  examplesNotUsed: Rejection[];
  authoredErrors: string[];
  rows: CoverageRow[];
}

export interface BankInputs {
  /** Contents of data/psf-questions.tsv. */
  authored: string;
  /** Database examples rejected on review: `${entryId} e1|e2` -> reason. */
  rejectExamples?: Record<string, string>;
  /** Database-example questions given further answers on review: `<ID> e1` -> also accepted / left unscored. */
  amendExamples?: Record<string, { accept?: string[]; unscored?: string[]; reason?: string }>;
  /** Question ids whose unusual answer was checked by hand: id -> reason. */
  approvedAnswers?: Record<string, string>;
  /** Extra unscored answers for a row's first example (reviewed in an earlier version). */
  nearMissReview?: Record<string, { add: string[]; reason: string }>;
}

export function buildBank(rows: PsfRow[], inputs: BankInputs): { questions: BankQuestion[]; report: BankReport } {
  const byId = new Map(rows.map((r) => [r.entry.id, r]));
  const approved = new Set(Object.keys(inputs.approvedAnswers ?? {}));
  const rejectExamples = new Map<string, string>(Object.entries(inputs.rejectExamples ?? {}).map(([k, v]) => {
    const [ref, which] = k.split(/\s+/);
    return [`${internalIdLoose(ref ?? '') ?? ref}|${FORMAT}|${which}`, v] as [string, string];
  }));
  const rejected: Rejection[] = [];
  const examplesNotUsed: Rejection[] = [];
  const kept = new Map<string, Candidate[]>(rows.map((r) => [r.entry.id, []]));
  const seenSentences = new Map<string, string>();
  const usedRejects = new Set<string>();
  const usedAmends = new Set<string>();
  /** "A-0002|blank-typed|e1" -> "A0002 e1" (the key used in the review file). */
  const shortRef = (id: string) => `${byId.get(id.split('|')[0]!)?.entry.workbookId.slice(5) ?? ''} ${id.split('|')[2]}`;

  // No cue is shown before answering (2026-11-19), so a multi-word verb blank such as "The
  // match was called ___" is fixed by the sentence alone. As a safety net, a word that forms
  // ANOTHER construction the database lists for the same verb in the same frame (call off /
  // call up) is left unscored rather than marked wrong.
  const VERB_CLASSES = new Set<CategoryId>(['phrasal-verb', 'phrasal-prepositional-verb', 'prepositional-verb']);
  const phrasesByHead = new Map<string, string[][]>();
  for (const r of rows) {
    if (!VERB_CLASSES.has(r.entry.category) && r.entry.category !== 'verb-prep') continue;
    const head = r.entry.headword.toLowerCase().trim();
    const ph = particlePhrase(r.entry.term);
    if (head && ph.length) (phrasesByHead.get(head) ?? phrasesByHead.set(head, []).get(head)!).push(ph);
  }
  const sameVerbAlternatives = (q: Candidate, row: PsfRow): string[] => {
    if (!VERB_CLASSES.has(row.entry.category)) return [];
    const own = particlePhrase(row.entry.term);
    const pos = own.indexOf(q.answer);
    if (pos < 0) return [];
    const out = new Set<string>();
    for (const ph of phrasesByHead.get(row.entry.headword.toLowerCase().trim()) ?? []) {
      if (ph.length === own.length && ph.every((w, i) => i === pos || w === own[i]) && !q.accepted.includes(ph[pos]!)) out.add(ph[pos]!);
    }
    return [...out];
  };
  const consider = (q: Candidate, row: PsfRow) => {
    if (q.cue === '-') delete q.cue;
    const alternatives = sameVerbAlternatives(q, row);
    if (alternatives.length) q.nearMiss = [...new Set([...q.nearMiss, ...alternatives])].sort();
    const amend = inputs.amendExamples?.[shortRef(q.id)];
    if (amend && q.origin !== 'authored') {
      usedAmends.add(shortRef(q.id));
      for (const a of amend.accept ?? []) if (!q.accepted.includes(a)) q.accepted.push(a);
      q.nearMiss = [...new Set([...q.nearMiss, ...(amend.unscored ?? [])])].filter((w) => !q.accepted.includes(w)).sort();
    }
    const reject = (reason: string) => rejected.push({ entryId: q.entryId, id: q.id, origin: q.origin, sentence: q.sentence, reason });
    const problems = verify(q, row, approved);
    if (problems.length) return reject(problems.join('; '));
    const list = kept.get(row.entry.id)!;
    const twin = list.find((o) => tooSimilar(o, q));
    if (twin) return reject(`too similar to ${twin.id} to count as a distinct question`);
    const key = normalizeAnswer(q.sentence);
    const elsewhere = seenSentences.get(key);
    if (elsewhere) return reject(`same sentence as ${elsewhere}`);
    seenSentences.set(key, q.id);
    list.push(q);
  };

  for (const row of rows) {
    for (const q of fromTestItems(row)) consider(q, row);
  }
  for (const row of rows) {
    const { questions, skipped } = fromExamples(row, inputs.nearMissReview?.[row.entry.id]?.add ?? []);
    examplesNotUsed.push(...skipped);
    for (const q of questions) {
      const why = rejectExamples.get(q.id);
      if (why !== undefined) {
        usedRejects.add(q.id);
        examplesNotUsed.push({ entryId: q.entryId, id: q.id, origin: q.origin, sentence: q.sentence, reason: `rejected on review: ${why}` });
      } else consider(q, row);
    }
  }
  const parsed = parseAuthored(inputs.authored);
  const authoredErrors = [...parsed.errors];
  for (const id of rejectExamples.keys()) if (!usedRejects.has(id)) authoredErrors.push(`example review: ${id} is not a question that was generated`);
  for (const k of Object.keys(inputs.amendExamples ?? {})) if (!usedAmends.has(k)) authoredErrors.push(`example review: amendment "${k}" does not match a generated question`);
  for (const a of parsed.lines) {
    const row = byId.get(a.entryId);
    if (!row) {
      authoredErrors.push(`line ${a.line}: ${a.entryId} is not a row of PSF_MASTER`);
      continue;
    }
    const q = fromAuthored(a);
    if (typeof q === 'string') authoredErrors.push(q);
    else consider(q, row);
  }

  const questions: BankQuestion[] = [];
  const coverage: CoverageRow[] = [];
  for (const row of rows) {
    const list = kept.get(row.entry.id)!;
    const tested = new Set(list.flatMap((q) => q.accepted));
    for (const q of list) {
      const { full: _full, governed: _governed, ...stored } = q;
      questions.push(stored);
    }
    coverage.push({
      entryId: row.entry.id,
      workbookId: row.entry.workbookId,
      term: row.entry.term,
      category: row.entry.category,
      questions: list.length,
      fromExamples: list.filter((q) => q.origin !== 'authored').length,
      authored: list.filter((q) => q.origin === 'authored').length,
      untestedMembers: row.members.filter((m) => !tested.has(m) && !(ALWAYS_EQUIVALENT[m] ?? []).some((x) => tested.has(x))),
    });
  }
  const testable = coverage.filter((c) => c.questions > 0);
  const covered = testable.filter((c) => c.questions >= MIN_QUESTIONS).length;
  const byCategory: BankReport['byCategory'] = {};
  for (const c of testable) {
    const b = (byCategory[c.category] ??= { applications: 0, covered: 0, questions: 0 });
    b.applications++;
    b.questions += c.questions;
    if (c.questions >= MIN_QUESTIONS) b.covered++;
  }
  const count = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
  return {
    questions,
    report: {
      totalApplications: testable.length,
      referenceOnly: coverage.filter((c) => c.questions === 0),
      covered,
      coveragePercent: testable.length ? Math.round((covered / testable.length) * 10000) / 100 : 0,
      incomplete: testable.filter((c) => c.questions < MIN_QUESTIONS),
      questions: questions.length,
      byOrigin: count(questions.map((q) => q.origin)),
      byCategory,
      multiword: questions.filter((q) => q.answer.includes(' ')).length,
      zeroPreposition: questions.filter((q) => q.answer === NO_PREP).length,
      withCue: questions.filter((q) => q.cue).length,
      withAlternatives: questions.filter((q) => q.accepted.length > 1).length,
      rejected,
      examplesNotUsed,
      authoredErrors,
      rows: coverage,
    },
  };
}
