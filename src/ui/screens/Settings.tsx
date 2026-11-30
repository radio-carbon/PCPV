import { bankCoverage } from '../../core/engine/analytics.ts';
import { useRef, useState } from 'react';
import type { Settings as S } from '../../core/types.ts';
import { ImportError, validateExport } from '../../core/store/db.ts';
import { dayKey } from '../../core/engine/srs.ts';
import { useApp } from '../app.tsx';
import { Icon } from '../icons.tsx';
import { Confirm, Field, PageHead, Segmented, TOPIC_LABEL } from '../components.tsx';

export function SettingsScreen() {
  const app = useApp();
  const s = app.settings;
  const [confirm, setConfirm] = useState<null | 'reset' | 'restart' | { kind: 'import'; data: unknown; counts: string }>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<S>) => app.saveSettings(patch);
  const kb = app.index.kb;
  const byCat = app.index.entries.reduce<Record<string, number>>((m, e) => ((m[e.categoryLabel] = (m[e.categoryLabel] ?? 0) + 1), m), {});
  const held = kb.entries.length - app.index.entries.length;
  const cov = bankCoverage(app.index);
  const archivedReviews = app.archive.filter((a) => a.kind === 'review').length;
  const archivedMistakes = app.archive.filter((a) => a.kind === 'mistake').length;

  function download(data: unknown, name: string) {
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function exportData() {
    try {
      const data = await app.store.exportProgress(kb.dataVersion);
      download(data, `pcpv-progress-${dayKey(Date.now())}.json`);
      app.toast(`Exported ${data.stores.records.length} review records and ${data.stores.responses.length} answers.`);
    } catch (e) {
      app.toast(`Export failed: ${String(e)}`, true);
    }
  }

  async function exportBackup(key: string) {
    try {
      const data = await app.store.backupExport(key);
      download(data, `pcpv-pre-migration-${dayKey(new Date(data.exportedAt).getTime())}.json`);
      app.toast(`Downloaded the pre-migration backup (${data.stores.records.length} review records, ${data.stores.responses.length} answers).`);
    } catch (e) {
      app.toast(`Backup download failed: ${String(e)}`, true);
    }
  }

  async function pickFile(f: File | undefined) {
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const v = validateExport(data);
      setConfirm({ kind: 'import', data, counts: `${v.stores.records.length} review records, ${v.stores.responses.length} answers, ${v.stores.mistakes.length} mistakes, exported ${new Date(v.exportedAt).toLocaleString()}` });
    } catch (e) {
      app.toast(e instanceof ImportError ? e.message : `That file could not be read as JSON (${String(e)}). Nothing was changed.`, true);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <div className="page page-narrow">
      <PageHead eyebrow="Settings & data" title="Settings" />

      <section className="panel stack lg">
        <span className="section-label">Study plan</span>
        <div className="stack sm">
          <span className="eyebrow">Plan length</span>
          <Segmented label="Plan length" value={s.planDays} onChange={(v) => set({ planDays: v })} options={[{ value: 50, label: '50 days' }, { value: 75, label: '75 days' }, { value: 100, label: '100 days' }]} />
        </div>
        <div className="grid grid-2">
          <Field label="Plan start date">{(id) => <input id={id} className="input" type="date" value={s.planStart} max={dayKey(Date.now())} onChange={(e) => e.target.value && set({ planStart: e.target.value })} />}</Field>
          <Field label="Minutes per day">{(id) => <input id={id} className="input" type="number" min={5} max={240} value={s.minutesPerDay} onChange={(e) => set({ minutesPerDay: Math.max(5, Math.min(240, Number(e.target.value) || 30)) })} />}</Field>
          <Field label="New items per day" hint={`Leave empty for the automatic target (currently ${app.plan.newToday}).`}>
            {(id) => <input id={id} className="input" type="number" min={1} max={100} placeholder="auto" value={s.newPerDayOverride ?? ''} onChange={(e) => set({ newPerDayOverride: e.target.value ? Math.max(1, Math.min(100, Number(e.target.value))) : null })} />}
          </Field>
          <Field label="Quick Practice length">{(id) => <input id={id} className="input" type="number" min={3} max={30} value={s.quickLength} onChange={(e) => set({ quickLength: Math.max(3, Math.min(30, Number(e.target.value) || 5)) })} />}</Field>
        </div>
        <label className="check">
          <input type="checkbox" checked={s.includeSupplementary} onChange={(e) => set({ includeSupplementary: e.target.checked })} />
          <span>
            Include supplementary entries
            <span className="small faint" style={{ display: 'block' }}>Formal, academic, specialist or contested (“usage varies”) items. Off = focus on exam-pattern and high-frequency items only ({app.index.entries.filter((e) => e.examRelevance !== 'supplementary').length} entries).</span>
          </span>
        </label>
        <div className="row">
          <button className="btn ghost sm" onClick={() => setConfirm('restart')}>Restart plan from today</button>
        </div>
      </section>

      <section className="panel stack lg">
        <span className="section-label">Practice</span>
        <div className="stack sm">
          <span className="eyebrow">Feedback timing (practice modes)</span>
          <Segmented label="Feedback" value={s.feedback} onChange={(v) => set({ feedback: v })} options={[{ value: 'immediate', label: 'After each answer' }, { value: 'end', label: 'At the end' }]} />
        </div>
        <div className="stack sm">
          <span className="eyebrow">Motion</span>
          <Segmented label="Motion" value={s.reducedMotion} onChange={(v) => set({ reducedMotion: v })} options={[{ value: 'system', label: 'Follow system' }, { value: 'on', label: 'Reduce' }, { value: 'off', label: 'Allow' }]} />
        </div>
      </section>

      <section className="panel stack lg">
        <span className="section-label">Mastery thresholds</span>
        <p className="small muted">An application is “mastered” only when all three are met and it has no open mistake. “Different sentences” is how many distinct test sentences of the same construction you must have answered correctly (two is the database minimum). Lower values make mastery easier to reach — and less meaningful.</p>
        <div className="grid grid-3">
          <Field label="Separate days correct">{(id) => <input id={id} className="input" type="number" min={2} max={10} value={s.masteryMinSessions} onChange={(e) => set({ masteryMinSessions: Math.max(2, Math.min(10, Number(e.target.value) || 3)) })} />}</Field>
          <Field label="Different sentences correct">{(id) => <input id={id} className="input" type="number" min={1} max={5} value={s.masteryMinFormats} onChange={(e) => set({ masteryMinFormats: Math.max(1, Math.min(5, Number(e.target.value) || 2)) })} />}</Field>
          <Field label="Min. interval (days)">{(id) => <input id={id} className="input" type="number" min={7} max={120} value={s.masteryMinIntervalDays} onChange={(e) => set({ masteryMinIntervalDays: Math.max(7, Math.min(120, Number(e.target.value) || 21)) })} />}</Field>
        </div>
      </section>

      <section className="panel stack lg">
        <span className="section-label">Your data</span>
        <p className="small muted">Progress lives only in this browser (IndexedDB). Export regularly to keep a backup or move to another device. Importing replaces current progress in one atomic step — an invalid file changes nothing.</p>
        <div className="row">
          <button className="btn" onClick={exportData}><Icon name="download" size={16} /> Export progress</button>
          <button className="btn" onClick={() => fileRef.current?.click()}><Icon name="upload" size={16} /> Import progress…</button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" aria-label="Choose a PCPV export file" onChange={(e) => pickFile(e.target.files?.[0])} />
        </div>
        <hr className="divider" />
        <div className="row between">
          <span className="small muted">Delete all answers, schedules, mistakes and settings.</span>
          <button className="btn danger" onClick={() => setConfirm('reset')}><Icon name="trash" size={16} /> Reset progress…</button>
        </div>
      </section>

      {s.flaggedQuestions.length > 0 && (
        <section className="panel stack">
          <span className="section-label">Reported questions ({s.flaggedQuestions.length})</span>
          <p className="small muted">These are hidden from sessions. Restore one if you reported it by mistake.</p>
          <div className="list">
            {s.flaggedQuestions.map((qid) => (
              <div key={qid} className="list-item">
                <span className="grow mono xs truncate">{qid}</span>
                <button
                  className="btn ghost sm"
                  onClick={async () => {
                    await app.store.unflagQuestion(qid);
                    await app.refresh();
                  }}
                >
                  Restore
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="panel flat stack small">
        <span className="section-label">Database</span>
        <dl className="kv">
          <dt>Version</dt>
          <dd className="mono">{kb.dataVersion} (schema {kb.schemaVersion})</dd>
          <dt>Entries</dt>
          <dd>{app.index.entries.length} active{held > 0 && ` · ${held} reference only (no preposition to test)`} · {kb.questions.length.toLocaleString()} fill-in-the-blank questions</dd>
          <dt>Built from</dt>
          <dd>{kb.generatedFrom.join(', ')}</dd>
          <dt>Usage varies</dt>
          <dd>{app.index.entries.filter((e) => e.verification === 'usage-varies').length} entries flagged by the source</dd>
          <dt>Coverage</dt>
          <dd>{cov.covered.toLocaleString()} of {cov.applications.toLocaleString()} applications have at least two verified questions ({cov.percent.toFixed(1)}%){cov.incomplete.length > 0 && ` · ${cov.incomplete.length} incomplete`}</dd>
          <dt>Not dictionary-checked</dt>
          <dd>{app.index.entries.filter((e) => e.verification === 'unverified').length} entries were drafted or restored for the PSF expansion (labelled in the Explorer)</dd>
          <dt>Retired</dt>
          <dd>{kb.retired.length} entries of earlier databases are outside this one; your progress on them is archived{archivedReviews + archivedMistakes > 0 && ` (${archivedReviews} review records, ${archivedMistakes} mistakes)`}</dd>
          <dt>Baseline</dt>
          <dd>{Object.keys(s.topicBaseline).length ? Object.entries(s.topicBaseline).map(([t, v]) => `${TOPIC_LABEL[t]} ${Math.round((v ?? 0) * 100)}%`).join(' · ') : s.diagnosticDone ? 'diagnostic taken' : 'no diagnostic yet'}</dd>
        </dl>
        <div className="chips">
          {Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => <span key={k} className="tag">{k} {v}</span>)}
        </div>
        <p className="faint xs">Curriculum labels come from the workbook: “ICSE syllabus topic” = prepositions and phrasal/prepositional verbs are tested in the ICSE English Language grammar question. It is a topic-level label, not a claim that an individual item is prescribed.</p>
        {!s.diagnosticDone && <button className="btn sm" onClick={() => app.start('diagnostic')}>Take the diagnostic</button>}
      </section>

      {app.migrations.length > 0 && (
        <section className="panel flat stack small">
          <span className="section-label">Database migrations</span>
          <p className="small muted">When the database changes, progress on entries that left it is archived (never deleted), and a full copy of your progress from before the change is kept. The backup file restores that exact state if you import it.</p>
          <div className="list">
            {[...app.migrations].reverse().map((m) => (
              <div key={m.at} className="list-item">
                <span className="grow stack sm" style={{ gap: 2 }}>
                  <span className="xs mono">{new Date(m.at).toLocaleString()} · {m.fromDataVersion ?? 'new'} → {m.toDataVersion}</span>
                  <span className="xs muted">
                    {m.activeEntries} active entries · archived {m.archivedReviews} review records and {m.archivedMistakes} mistakes
                    {m.restoredReviews + m.restoredMistakes > 0 && ` · restored ${m.restoredReviews + m.restoredMistakes}`}
                    {m.carried.length > 0 && ` · carried ${m.carried.map((c) => `${c.from}→${c.to}`).join(', ')}`}
                  </span>
                </span>
                {m.backupKey && (
                  <button className="btn ghost sm" onClick={() => exportBackup(m.backupKey!)}>
                    <Icon name="download" size={16} /> Backup
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {confirm === 'reset' && (
        <Confirm
          title="Reset all progress?"
          danger
          word="RESET"
          confirmLabel="Delete everything"
          onCancel={() => setConfirm(null)}
          onConfirm={async () => {
            setConfirm(null);
            try {
              await app.store.resetProgress('RESET');
              await app.refresh();
              app.toast('All progress deleted.');
            } catch (e) {
              app.toast(`Reset failed: ${String(e)}`, true);
            }
          }}
        >
          <p>This permanently deletes every answer, schedule, mistake and setting in this browser. Export first if you might want it back.</p>
        </Confirm>
      )}
      {confirm === 'restart' && (
        <Confirm title="Restart the plan from today?" confirmLabel="Restart plan" onCancel={() => setConfirm(null)} onConfirm={() => { setConfirm(null); void set({ planStart: dayKey(Date.now()) }); }}>
          <p>Day 1 becomes today. Nothing you have learned is lost — targets are simply recalculated for the remaining items.</p>
        </Confirm>
      )}
      {confirm && typeof confirm === 'object' && (
        <Confirm
          title="Replace current progress?"
          danger
          confirmLabel="Import and replace"
          onCancel={() => setConfirm(null)}
          onConfirm={async () => {
            const data = confirm.data;
            setConfirm(null);
            try {
              const r = await app.store.importProgress(data);
              await app.refresh();
              app.toast(`Imported ${r.counts.reviews} review records and ${r.counts.responses} answers.`);
            } catch (e) {
              app.toast(`Import failed — existing progress was kept. ${String(e)}`, true);
            }
          }}
        >
          <p>The file contains {confirm.counts}.</p>
          <p>Your current progress in this browser will be replaced. Consider exporting it first.</p>
        </Confirm>
      )}
    </div>
  );
}
