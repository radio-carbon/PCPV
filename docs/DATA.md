# PCPV data pipeline and question bank

## Sources (read-only inputs)

| File | What it holds |
|---|---|
| `PCPV_DATABASE.xlsx` | **The single source of truth** (since 2026-11-19; it replaced `PSF_MASTER_DATABASE.xlsx`, which is no longer read). Same layout, plus the workbook's own multi-word normalisation of 15 Nov 2026: Main / Secondary Prepositional Word hold single words, the class "Complex (multiword) preposition" is renamed "Fixed prepositional frame (single-word test)" (internal id still `complex-prep`), and Usage Notes carry "One-word test items". Sheet `PSF_MASTER`: 2,872 rows × 29 columns, one row per construction or distinct sense (an *application*). `PSF_INDEX` holds the workbook's own live counts, used as a cross-check. `CLASSIFICATION_AUDIT` labels rows of earlier databases that are still out of scope. The other sheets are the workbook's archive and are not read. |
| `data/psf-questions.tsv` | Hand-written test sentences, one per line: `ID<TAB>sentence<TAB>cue`. |
| `data/psf-question-review.json` | Review decisions on the workbook's own example sentences. |
| `data/removed-questions-2026-11-19.tsv` | Authored questions removed by the 2026-11-19 audit, each with its reason (no preposition needed, or the answer is not a preposition). |
| `data/REVIEW-2026-11-19.md` | Judgement calls left for a human: reference-only rows, debated word classes, questions that used to rely on a cue. |
| `data/legacy/pcpv-db-v2.json` | The previous database, read only for its retired-entry labels (so archived progress keeps its name). |

## Pipeline (`npm run import-data`: `src/core/import/psf.ts` → `bank.ts` → `pipeline.ts`)

1. The `PSF_MASTER` header must match the 29 expected columns exactly.
2. IDs: `PCPV-A0198` → `A-0198`, the ID learner progress is stored under. The P series becomes `PN-0001…`, because v1 used `P-0001…P-0009` for entries that no longer exist.
3. Every row becomes an entry. An unknown construction category, difficulty, relevance or exam priority, an empty required field or a repeated ID is an **error that stops the import** — no row is dropped silently. The importer also checks its counts per construction category against `PSF_INDEX`.
4. Column mapping: Construction Category → one of 18 categories; Category (and, for multi-word verbs, the construction category) → one of six topics; Main / Secondary Prepositional Word → the words a blank may test; Accepted Variants and slash alternants (`alarmed at/by`) → extra accepted answers; Verification Status → `established` / `usage-varies` / `unverified` (the workbook's exact wording is kept and shown).
5. The question bank is built (below), validated, and written to `src/data/pcpv-db.json`. The full bank with every field goes to `data/question-bank.json` for auditing, and `data/IMPORT_REPORT.md` reports coverage and lists every incomplete application and rejected candidate.

## Question bank (`src/core/import/bank.ts`)

Every question is a **typed fill-in-the-blank**. There are no options, and nothing on screen shows the answer.

**The four rules (2026-11-19 audit, enforced by `verify` and again by `validate.ts`)**
1. *One word per blank.* A multi-word expression is tested one constituent at a time: `in front ___ the gate` → of, `___ front of the gate` → in, never `___ the gate` → in front of. The same holds for phrasal-prepositional verbs (`put up ___ the noise` → with). A two-word alternative ("as to" for "about") is left unscored, never accepted; only the open spelling "on to" is accepted for "onto".
2. *Every blank needs a preposition or particle.* No "no preposition" (`[Ø]`) blanks and no answers that are pronouns, adverbs or nouns (`[!me]`, ago, way). A row left with no question is **reference-only**: `held` is set, it stays in the Explorer with all its fields, and it is not practised, planned or counted.
3. *No hint before answering.* No cue is shown, and the automatic "Meaning: …" cue is gone. The one exception is a transformation row's source sentence ("Rewrite using 'too': …"), which is the task itself. On the question card the three kinds of multi-word verb all show the tag "Phrasal verbs", because "Phrasal-prepositional verbs" would give the frame away. As a safety net for multi-word verbs, a particle that forms another construction the database lists for the same verb in the same frame (call off / call up) is left unscored rather than marked wrong.
4. *The explanation comes after the answer.* It is shown only in the feedback panel (or on the results screen of an exam), and it is always the explanation of the question's own entry.

**Where sentences come from**
- *Workbook test items*: the "One-word test items" of a row's Usage Notes (origin `database-test-item`). The workbook gives each frame one sentence twice (once per word); because two questions on one sentence do not count as distinct, the second is reported as a near-copy and the other word is tested in a different sentence.
- *Database examples*: Example Sentence 1 and 2, used only when the sentence is complete and plain, and the tested word can be located with certainty. Otherwise the example is skipped and listed in the report. When the located span is a multi-word group, example 1 blanks its last word and example 2 its first.
- *Authored* (`data/psf-questions.tsv`): written for this bank, mainly to give every application its second sentence. The syntax is:
  - `[of]`: the answer.
  - `[on|upon]`: both are correct.
  - `[to~with]`: `with` is a real pattern of the row but not this sentence's, so it is left **unscored** rather than marked wrong.
  - `[Ø]` (no preposition) and `[!me]` (non-preposition answer) are still parsed but are rejected since 2026-11-19.
  - The optional third column is shown above the sentence; it is allowed only for a transformation row's source sentence.

**Checks every stored question passes** (`verify`). Status is `verified` because unverified candidates are not stored:
- Exactly one blank; it reads as a sentence; at least four words; no slashes, brackets or rewrite arrows.
- The answer is one of the row's own prepositional words (or a word of its construction). A blank may not test an unrelated word.
- A "no preposition" answer is allowed only on rows about omitting one.
- A cue never contains a multi-word answer or the particle being tested.
- No two questions of one application are near-copies (≥60% shared content words), so swapping a name does not count as a second question. No sentence appears twice in the bank.

**Coverage** = applications with ≥ 2 verified questions ÷ testable (not reference-only) applications × 100, computed from the stored bank each time (`bankCoverage`). The import report lists every application below 2.

## Answer checking (`src/core/engine/evaluate.ts`)

A typed answer is lower-cased and trimmed, inner spaces are collapsed, and punctuation is dropped. It is then compared **exactly** with the question's accepted list. There is no fuzzy or "contains" matching: `accused of` is wrong for `of`, and so are `up` and `with` for `up with`. Anything listed as unscored is left out of scoring and scheduling. For a no-preposition blank, `—`, `-`, `x`, `none` or `no preposition` all count.

## Progress (per application)

Each `ReviewRecord` belongs to one application (entry), never to a preposition. Mastering one use of *in* says nothing about another.

The record keeps:
- `questionsSeen`: distinct sentences answered.
- `questionsCorrect`: distinct sentences answered correctly.

Mastery needs correct answers on ≥ 3 separate days and on ≥ 2 different sentences, an interval of ≥ 21 days, and no open mistake (all configurable). A new visit to an application prefers a sentence not yet answered (`pickQuestion`). The **Coverage Run** mode serves applications not yet tested on two sentences.

## Migration

`Store.reconcile` runs once per database version, after a full backup:
- Every entry active in v2 is still active.
- Progress v2 had archived on rows that PSF restores is moved back.
- Progress on entries that are still out of scope stays archived, never deleted.

Answers to multiple-choice, flashcard and other earlier question types stay in history and count when a record is replayed. Because those records carry no per-sentence data, an item marked mastered before v3 shows as provisional until it is answered correctly in a second sentence.
