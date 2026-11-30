// Answer checking for typed blanks.
//
// An answer is correct only if, after trimming, lower-casing and collapsing spaces, it equals
// one of the question's explicitly listed answers. There is no fuzzy or "contains" matching:
// "accused of" is not accepted for "of". An answer that is a real but different pattern of
// the same construction (also an explicit list) is left unscored rather than marked wrong.
import type { Question } from '../types.ts';
import { normalizeAnswer } from '../lang.ts';
import { NO_PREP, NO_PREP_TYPED } from './questions.ts';

export type Verdict = 'correct' | 'incorrect' | 'ungraded';

export interface Evaluation {
  verdict: Verdict;
  given: string;
  /** Extra line shown with the feedback. */
  note?: string;
}

export function evaluate(q: Question, response: { text?: string }): Evaluation {
  const given = normalizeAnswer(response.text ?? '');
  if (!given) return { verdict: 'incorrect', given: '(blank)' };
  // Every way of typing "no word" (—, -, x, none …) counts as the same answer.
  const same = (a: string) => normalizeAnswer(a) === given || (a === NO_PREP && NO_PREP_TYPED.includes(given));
  const accepted = q.accepted.map(normalizeAnswer);
  if (q.accepted.some(same)) {
    const target = normalizeAnswer(q.correctDisplay);
    return given === target || accepted[0] === given || accepted.length === 1 || q.correctDisplay.startsWith('no word')
      ? { verdict: 'correct', given }
      : { verdict: 'correct', given, note: `Also correct here. The sentence was written with “${q.correctDisplay}”.` };
  }
  if (q.nearMiss?.some(same)) {
    return {
      verdict: 'ungraded',
      given,
      note: `“${given}” is a real pattern of this construction, but not the one this sentence uses. Not scored — compare the meanings.`,
    };
  }
  return { verdict: 'incorrect', given };
}
