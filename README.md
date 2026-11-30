# PCPV — Prepositions, Collocations & Phrasal Verbs

An adaptive, local-first preposition-mastery lab for ICSE Class 10: the 2,872 applications of `PCPV_DATABASE.xlsx` (prepositions, collocations, phrasal / prepositional / phrasal-prepositional verbs, gerund and clause syntax, transformation patterns; 45 zero-preposition and pronoun-case rows are kept as reference only), a bank of 5,792 typed fill-in-the-blank questions — one preposition or particle per blank, no hints, explanation after the answer — with at least two distinct sentences per testable application, spaced repetition with explicit mastery rules, and a 50/75/100-day study plan. Progress lives in the browser (IndexedDB); nothing needs a server or the internet after loading.

## Run

Requires Node 22.18+ (uses built-in TypeScript type stripping for the import script).

```bash
npm install
npm run local          # production build + preview at http://localhost:4317
```

Other commands:

| Command | What it does |
|---|---|
| `npm run import-data` | Rebuild `src/data/pcpv-db.json`, `data/question-bank.json` and `data/IMPORT_REPORT.md` from the PSF workbook and `data/psf-questions.tsv`; prints coverage (writes nothing if validation fails; safe to re-run) |
| `node scripts/bank-todo.ts` | List applications with fewer than two verified questions (`all` lists the covered ones) |
| `npm test` | Unit/integration tests (database, engine, scheduler, persistence) |
| `npm run typecheck` | Strict TypeScript check |
| `npm run build` | Typecheck + production build into `dist/` |
| `npm run e2e` | Browser walkthrough against a running preview (`playwright-core`; set `CHROME` if Chromium is elsewhere). Screenshots go to `test-results/` |
| `npm run dev` | Vite dev server (slow on low-power machines; prefer `npm run local`) |

`dist/` is a static site (hash routing, relative paths) and can be hosted anywhere or opened from a local server.

## What's inside

- **Dashboard** — today's recommended activity, plan targets, due reviews, streak, mastery distribution, topic proficiency, resume of interrupted sessions.
- **Every question is typed fill-in-the-blank**: a whole sentence with the prepositional expression missing; no options, no hints; multi-word answers supported; immediate feedback with the answer and the rule.
- **Learn** — study card (meaning, pattern, examples, classic error) followed by a check in a sentence the card did not show.
- **Practice** — 10 modes, all typed: Standard Quiz (exactly 10, enforced in the engine), Quick, Topic, Weakness Trainer, Spaced Revision, Coverage Run (applications not yet tested on two sentences), Mixed, Timed Exam (ICSE Q5(ii)-style preset or custom), Mistake Notebook, Mastery Challenge.
- **Revision** — due / overdue / weak / recently missed / repeatedly confused.
- **Explorer** — search and filter all applications (`|of|` finds a prepositional word); detail page with grammar, examples, errors, related rows, provenance, its test sentences (answers hidden until you have typed them) and your review history.
- **Mistake Notebook** — every miss with context; resolved only by demonstrated improvement.
- **Analytics** (accuracy, plus application coverage: database coverage, applications tested twice / not yet, mastered, needing revision, per category), **Study Plan**, **Settings & Data** (export / import / reset, mastery thresholds, reported questions).

## Learning rules

- **Scheduler** (`src/core/engine/srs.ts`): modified SM-2. Wrong → back in 10 minutes, ease −0.2. Right → 1 day, 3 days, then interval × ease (cap 120 days). Only the first success per day can lengthen an interval. Self-rated flashcards cannot schedule beyond 7 days.
- **Mastery** (`mastery.ts`), per application: correct on ≥3 separate days, in ≥2 different sentences, interval ≥21 days, latest answer correct, no open mistake (all configurable). "Needs attention" overrides on recurring failures.
- **Mistakes** resolve after 2 correct answers on the construction since the miss, one of them on a later day.
- **Plan** (`plan.ts`): new items spread over the first 85% of the plan, recomputed daily from what is left (missed days never pile up); reviews capped per day, most overdue first. Each new item is costed with the ~4–5 reviews it creates in its first month, so the plan says how many new items a day the minutes budget really sustains.
- **Database migration** (`Store.reconcile`, once per database version): progress on entries that left the active set moves to an `archive` store (never deleted) after a full backup; answers, sessions and days stay as history; active statistics use only the active set. Settings → Database migrations shows the log and downloads the pre-migration backup.
- **Ambiguity**: a typed answer that is a real but different pattern for the word is *not scored*. Any question can be reported from its feedback panel; this voids the answer, rebuilds the item's schedule from the remaining answers, and hides the question.

## Project structure

```
PCPV_DATABASE.xlsx                  active source workbook (read-only)
PSF_MASTER_DATABASE.xlsx            previous source (no longer read)
data/psf-questions.tsv              hand-written test sentences (format in docs/DATA.md)
data/psf-question-review.json       review decisions on the workbook's example sentences
data/question-bank.json             generated: every question with all its fields (for auditing)
data/IMPORT_REPORT.md               generated: import, coverage and validation report
data/legacy/                        earlier databases (v1, v2) and their review files, for migration
PCPV_ICSE_FILTERED_DATABASE.xlsx    v2 source workbook (no longer read)
English_Usage_Database_Final.xlsx   original workbook (provenance only)
index.html                          original quiz page (no longer read)
docs/DATA.md                        pipeline, question bank, answer checking, progress
scripts/import.ts                   sources → database
scripts/bank-todo.ts                lists applications short of two questions
scripts/e2e.mjs                     browser walkthrough
app/index.html                      Vite entry
src/core/types.ts                   data model
src/core/import/                    xlsx reader, PSF reader, question bank, validation, pipeline
src/core/engine/                    kb index, questions, evaluation, srs, mastery, sessions/modes, plan, analytics, progress
src/core/store/db.ts                IndexedDB store, migrations, export/import, void & replay
src/ui/                             React UI: styles (design tokens), components, router, screens
tests/                              Vitest suites
```

## Limitations

See `data/IMPORT_REPORT.md`. The workbook marks 1,968 of its rows as drafted for the PSF expansion and "not yet checked against a dictionary"; the Explorer labels them. The 2,794 authored sentences were written and machine-checked for this bank but not reviewed by a teacher — use **Report a problem** on any question you disagree with (it voids the answer and hides the question). At ~2,900 applications, a 75-day plan needs well over an hour a day; the Study Plan says what your time budget sustains.
