// Small English helpers used by the importer and question generator.

/** Prepositions that may be blanked and offered as alternatives. */
export const PREPOSITIONS = [
  'about', 'above', 'across', 'after', 'against', 'along', 'among', 'around', 'at', 'before',
  'behind', 'below', 'beneath', 'beside', 'besides', 'between', 'beyond', 'by', 'down', 'during',
  'for', 'from', 'in', 'into', 'like', 'of', 'off', 'on', 'onto', 'out', 'over', 'past', 'round',
  'since', 'through', 'till', 'to', 'towards', 'under', 'until', 'up', 'upon', 'with', 'within', 'without',
] as const;

/** Adverb particles found in phrasal verbs. */
export const PARTICLES = [
  'about', 'across', 'ahead', 'along', 'apart', 'around', 'aside', 'away', 'back', 'behind', 'by',
  'down', 'forward', 'in', 'off', 'on', 'out', 'over', 'round', 'through', 'together', 'under', 'up',
] as const;

const PREP_SET = new Set<string>(PREPOSITIONS);
const PARTICLE_SET = new Set<string>(PARTICLES);
export const isPrep = (w: string) => PREP_SET.has(w.toLowerCase());
export const isParticle = (w: string) => PARTICLE_SET.has(w.toLowerCase());

const IRREGULAR: Record<string, string[]> = {
  be: ['am', 'is', 'are', 'was', 'were', 'been', 'being'],
  bear: ['bore', 'borne'], beat: ['beat', 'beaten'], become: ['became'], begin: ['began', 'begun'],
  bend: ['bent'], bet: ['bet'], bite: ['bit', 'bitten'], blow: ['blew', 'blown'], break: ['broke', 'broken'],
  bring: ['brought'], build: ['built'], burn: ['burnt'], buy: ['bought'], catch: ['caught'],
  choose: ['chose', 'chosen'], come: ['came'], cost: ['cost'], cut: ['cut'], deal: ['dealt'],
  dig: ['dug'], do: ['did', 'done', 'does'], draw: ['drew', 'drawn'], dream: ['dreamt'], drink: ['drank', 'drunk'],
  drive: ['drove', 'driven'], eat: ['ate', 'eaten'], fall: ['fell', 'fallen'], feed: ['fed'], feel: ['felt'],
  fight: ['fought'], find: ['found'], fly: ['flew', 'flown'], forbid: ['forbade', 'forbidden'],
  forget: ['forgot', 'forgotten'], forgive: ['forgave', 'forgiven'], freeze: ['froze', 'frozen'],
  get: ['got', 'gotten'], give: ['gave', 'given'], go: ['went', 'gone', 'goes'], grow: ['grew', 'grown'],
  hang: ['hung'], have: ['had', 'has'], hear: ['heard'], hide: ['hid', 'hidden'], hit: ['hit'], hold: ['held'],
  hurt: ['hurt'], keep: ['kept'], know: ['knew', 'known'], lay: ['laid'], lead: ['led'], lean: ['leant'],
  learn: ['learnt'], leave: ['left'], lend: ['lent'], let: ['let'], lie: ['lay', 'lain', 'lying'], light: ['lit'],
  lose: ['lost'], make: ['made'], mean: ['meant'], meet: ['met'], pay: ['paid'], put: ['put'], quit: ['quit'],
  read: ['read'], ride: ['rode', 'ridden'], ring: ['rang', 'rung'], rise: ['rose', 'risen'], run: ['ran'],
  say: ['said'], see: ['saw', 'seen'], seek: ['sought'], sell: ['sold'], send: ['sent'], set: ['set'],
  shake: ['shook', 'shaken'], shine: ['shone'], shoot: ['shot'], show: ['shown'], shut: ['shut'],
  sing: ['sang', 'sung'], sink: ['sank', 'sunk'], sit: ['sat'], sleep: ['slept'], slide: ['slid'],
  speak: ['spoke', 'spoken'], spend: ['spent'], spring: ['sprang', 'sprung'], stand: ['stood'],
  steal: ['stole', 'stolen'], stick: ['stuck'], sting: ['stung'], strike: ['struck'], swear: ['swore', 'sworn'],
  sweep: ['swept'], swim: ['swam', 'swum'], swing: ['swung'], take: ['took', 'taken'], teach: ['taught'],
  tear: ['tore', 'torn'], tell: ['told'], think: ['thought'], throw: ['threw', 'thrown'],
  understand: ['understood'], wake: ['woke', 'woken'], wear: ['wore', 'worn'], win: ['won'],
  wind: ['wound'], withdraw: ['withdrew', 'withdrawn'], write: ['wrote', 'written'],
};

const VOWELS = /[aeiou]/;

/** Plausible inflected forms of a single word (verb, noun or adjective). */
export function wordForms(word: string): Set<string> {
  const w = word.toLowerCase();
  const out = new Set<string>([w]);
  for (const f of IRREGULAR[w] ?? []) out.add(f);
  out.add(w + 's');
  out.add(w + 'es');
  out.add(w + 'ed');
  out.add(w + 'ing');
  if (w.endsWith('e')) {
    out.add(w + 'd');
    out.add(w.slice(0, -1) + 'ing');
  }
  if (w.endsWith('y') && w.length > 2 && !VOWELS.test(w.at(-2) ?? '')) {
    out.add(w.slice(0, -1) + 'ies');
    out.add(w.slice(0, -1) + 'ied');
  }
  const last = w.at(-1) ?? '';
  if (/[bdgklmnprt]/.test(last) && VOWELS.test(w.at(-2) ?? '') && !VOWELS.test(w.at(-3) ?? 'a')) {
    out.add(w + last + 'ed');
    out.add(w + last + 'ing');
  }
  // British/American -ise/-ize spellings.
  for (const f of [...out]) if (f.includes('is')) out.add(f.replace(/is(e|ed|es|ing)$/, 'iz$1'));
  return out;
}

/** Splits into word tokens while remembering their character offsets. */
export function tokenize(s: string): { word: string; start: number; end: number }[] {
  const out: { word: string; start: number; end: number }[] = [];
  for (const m of s.matchAll(/[A-Za-z][A-Za-z'’-]*/g)) {
    const start = m.index ?? 0;
    out.push({ word: m[0].toLowerCase(), start, end: start + m[0].length });
  }
  return out;
}

/** Canonical form for comparing typed answers. */
export function normalizeAnswer(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[.,!?;:"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalises whitespace and typographic quirks without changing meaning. */
export function cleanText(s: string): string {
  return s.replace(/ /g, ' ').replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
}

export const CONTENT_STOP = new Set([
  'a', 'an', 'the', 'sb', 'sth', 'somebody', 'something', 'someone', 'to', 'of', 'in', 'on', 'at', 'for',
  'with', 'and', 'or', 'be', 'do', 'doing', 'is', 'that', 'it', 'by', 'from', 'about', 'as', 'not', 'your',
]);

export function contentWords(s: string): Set<string> {
  return new Set(tokenize(s).map((t) => t.word).filter((w) => !CONTENT_STOP.has(w) && w.length > 2));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Deterministic 32-bit string hash (FNV-1a). */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Seeded PRNG (mulberry32) so sessions and tests are reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(arr: readonly T[], rand: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}
