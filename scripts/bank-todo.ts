// Lists what the question bank still needs. Run with: node scripts/bank-todo.ts [all]
//   (default) every application with fewer than two verified questions, with its examples
//   all       every application with the questions it has (for reviewing the whole bank)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildKnowledgeBase, PREVIOUS_DB, QUESTION_FILE, REVIEW_FILE } from '../src/core/import/pipeline.ts';
import { SOURCE_XLSX } from '../src/core/import/psf.ts';

const root = resolve(import.meta.dirname, '..');
const review = JSON.parse(readFileSync(resolve(root, REVIEW_FILE), 'utf8'));
const { kb, report } = buildKnowledgeBase(new Uint8Array(readFileSync(resolve(root, SOURCE_XLSX))), {
  authored: readFileSync(resolve(root, QUESTION_FILE), 'utf8'), rejectExamples: review.rejectExamples, amendExamples: review.amendExamples, approvedAnswers: review.approvedAnswers, nearMissReview: review.nearMiss,
}, JSON.parse(readFileSync(resolve(root, PREVIOUS_DB), 'utf8')).retired);
const all = process.argv[2] === 'all';
const only = process.argv[3];
const byEntry = new Map<string, typeof kb.questions>();
for (const q of kb.questions) byEntry.set(q.entryId, [...(byEntry.get(q.entryId) ?? []), q]);
const sorted = [...kb.entries].sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id));
let cat = '';
for (const e of sorted) {
  const qs = byEntry.get(e.id) ?? [];
  if (!all && qs.length >= 2) continue;
  if (all && qs.length < 2) continue;
  if (only && e.category !== only) continue;
  if (e.category !== cat) console.log(`\n## ${(cat = e.category)}`);
  const used = new Set(qs.map((q) => q.id.split('|')[2]));
  const shown = qs.map((q) => `${q.id.split('|')[2]!.slice(0, 2)}: ${q.sentence} [${q.accepted.join('|')}${q.nearMiss.length ? `~${q.nearMiss.join('~')}` : ''}]`);
  const unused = e.examples.slice(0, 2).map((x, i) => (used.has(`e${i + 1}`) ? null : `x: ${x}`)).filter(Boolean);
  const head = all ? `${e.workbookId.slice(5)}` : `${e.workbookId.slice(5)} need${2 - qs.length} | ${e.term} | ${e.mainWord}${e.secondaryWords ? ` ; ${e.secondaryWords}` : ''} | ${e.meaning.slice(0, 70)}`;
  console.log([head, ...shown, ...unused].join(all ? ' ‖ ' : '\n   '));
}
console.error(`${report.bank.covered}/${report.bank.totalApplications} covered; ${report.bank.incomplete.length} incomplete; rejected ${report.bank.rejected.length}; errors ${report.workbookErrors.length}`);
for (const x of report.workbookErrors.slice(0, 30)) console.error('ERR', x);
for (const x of report.bank.rejected.filter((r) => r.origin === 'authored').slice(0, 60)) console.error('REJ', x.id, x.sentence, '::', x.reason);
