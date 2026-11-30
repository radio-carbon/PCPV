// Upgrading progress made with earlier databases (v1: 1,384 entries; v2: 904-row filtered database) to PSF.
import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { activeSet, DB_NAME, migrateTopicBaseline, Store, type ActiveSet } from '../src/core/store/db.ts';
import { createIndex } from '../src/core/engine/kb.ts';
import { newRecord } from '../src/core/engine/srs.ts';
import type { MistakeRecord, ResponseRecord, ReviewRecord, SessionRecord } from '../src/core/types.ts';
import { committedKb, legacyKb, v2Kb } from './helpers.ts';

const kb = committedKb();
const index = createIndex(kb);
const SET: ActiveSet = activeSet(index);
const T0 = new Date('2026-10-30T17:00:00').getTime();

/** The 20 entries the real learner had studied before the migration (from their browser). */
const LEARNER_IDS = ['A-0013', 'A-0095', 'A-0159', 'A-0175', 'C-0012', 'C-0070', 'C-0135', 'C-0151', 'D-0027', 'D-0066', 'D-0155', 'E-0017', 'E-0037', 'E-0085', 'F-0062', 'F-0120', 'H-0016', 'H-0050', 'I-0005', 'L-0037'];

const rec = (id: string, ok = true): ReviewRecord => ({
  ...newRecord(id, T0 - 3600_000),
  reps: ok ? 1 : 0,
  successes: ok ? 1 : 0,
  failures: ok ? 0 : 1,
  intervalDays: ok ? 1 : 0,
  lastReviewed: T0 - 3600_000,
  due: T0 + 86_400_000,
  history: [{ t: T0 - 3600_000, ok, format: 'blank-mcq' }],
  formatsCorrect: ok ? ['blank-mcq'] : [],
  successDays: ok ? ['2026-10-30'] : [],
  state: 'learning',
});
const resp = (id: string, i: number, ok: boolean): ResponseRecord => ({ key: `s-diag:${i}`, sessionId: 's-diag', questionId: `${id}|meaning-mcq|m`, entryId: id, format: 'meaning-mcq', topic: id.startsWith('D') ? 'phrasal-verb' : 'preposition', difficulty: 2, correct: ok, given: 'x', expected: 'y', t: T0 - 3600_000 + i, ms: 4000 });
const mistake = (id: string): MistakeRecord => ({ id: `${id}|meaning-mcq|m`, entryId: id, questionId: `${id}|meaning-mcq|m`, prompt: 'p', given: 'x', expected: 'y', explanation: 'e', firstMissed: T0 - 3600_000, lastMissed: T0 - 3600_000, misses: 1, correctSince: 0, laterDayCorrect: false, resolved: false, resolvedAt: null });

/** Creates a database exactly as PCPV v1 left it (schema version 1, no archive store). */
async function v1Database(factory: IDBFactory, data: { reviews: ReviewRecord[]; responses: ResponseRecord[]; mistakes: MistakeRecord[]; baseline?: Record<string, number> }) {
  await new Promise<void>((resolve, reject) => {
    const open = factory.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      const db = open.result;
      db.createObjectStore('reviews', { keyPath: 'entryId' });
      const responses = db.createObjectStore('responses', { keyPath: 'key' });
      responses.createIndex('entryId', 'entryId');
      responses.createIndex('sessionId', 'sessionId');
      responses.createIndex('t', 't');
      db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('startedAt', 'startedAt');
      db.createObjectStore('mistakes', { keyPath: 'id' }).createIndex('entryId', 'entryId');
      db.createObjectStore('days', { keyPath: 'day' });
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['reviews', 'responses', 'mistakes', 'sessions', 'days', 'meta'], 'readwrite');
      for (const r of data.reviews) tx.objectStore('reviews').put(r);
      for (const r of data.responses) tx.objectStore('responses').put(r);
      for (const m of data.mistakes) tx.objectStore('mistakes').put(m);
      const session: SessionRecord = { id: 's-diag', mode: 'diagnostic', startedAt: T0 - 3600_000, finishedAt: T0 - 3000_000, questionIds: data.responses.map((r) => r.questionId), answered: data.responses.length, correct: data.responses.filter((r) => r.correct).length, seed: 1, results: data.responses.map((r) => ({ verdict: r.correct ? 'correct' : 'incorrect', given: r.given })), feedback: 'immediate' };
      tx.objectStore('sessions').put(session);
      tx.objectStore('days').put({ day: '2026-10-30', answered: data.responses.length, correct: data.responses.filter((r) => r.correct).length, newLearned: data.reviews.length, minutes: 6 });
      tx.objectStore('meta').put({ key: 'settings', value: { planDays: 75, planStart: '2026-10-30', diagnosticDone: true, onboarded: true, topicBaseline: data.baseline ?? { preposition: 0.7, 'phrasal-verb': 0.5, collocation: 0.6 } } });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    open.onerror = () => reject(open.error);
  });
}

async function learnerStore() {
  const factory = new IDBFactory();
  const reviews = LEARNER_IDS.map((id, i) => rec(id, i % 4 !== 0));
  const responses = LEARNER_IDS.map((id, i) => resp(id, i, i % 4 !== 0));
  const mistakes = LEARNER_IDS.filter((_, i) => i % 4 === 0).map(mistake);
  await v1Database(factory, { reviews, responses, mistakes });
  const store = await Store.open(factory, DB_NAME, () => T0);
  return { factory, store, reviews, responses, mistakes };
}

describe('v1 -> PSF database migration', () => {
  it('upgrades the schema without touching data, then archives exactly the retired entries', async () => {
    const { store, reviews, responses, mistakes } = await learnerStore();
    expect([...store.db.objectStoreNames]).toContain('archive');
    expect((await store.snapshot()).records).toHaveLength(20); // schema upgrade alone changes nothing

    const result = await store.reconcile(SET);
    expect(result.changed).toBe(true);
    const snap = await store.snapshot();
    const activeIds = LEARNER_IDS.filter((id) => index.activeIds.has(id));
    const retiredIds = LEARNER_IDS.filter((id) => !index.activeIds.has(id));
    expect(activeIds).toHaveLength(14);
    // L-0037 (resemble, no preposition) is reference-only since 2026-11-19: held out of practice, its progress archived.
    expect(retiredIds).toEqual(['F-0062', 'F-0120', 'H-0016', 'H-0050', 'I-0005', 'L-0037']);

    // Active progress preserved exactly.
    expect(snap.records.map((r) => r.entryId).sort()).toEqual(activeIds);
    for (const r of snap.records) expect(r).toEqual(reviews.find((x) => x.entryId === r.entryId));
    // Retired progress archived, not deleted.
    const archivedReviews = snap.archive!.filter((a) => a.kind === 'review');
    expect(archivedReviews.map((a) => a.entryId).sort()).toEqual(retiredIds);
    for (const a of archivedReviews) expect(a.review).toEqual(reviews.find((x) => x.entryId === a.entryId));
    // Mistakes: active ones stay, retired ones are archived.
    expect(snap.mistakes.map((m) => m.entryId).sort()).toEqual(mistakes.filter((m) => index.activeIds.has(m.entryId)).map((m) => m.entryId).sort());
    expect(snap.archive!.filter((a) => a.kind === 'mistake').map((a) => a.entryId).sort()).toEqual(mistakes.filter((m) => !index.activeIds.has(m.entryId)).map((m) => m.entryId).sort());
    // History is untouched.
    expect(snap.responses).toEqual(expect.arrayContaining(responses));
    expect(snap.responses).toHaveLength(responses.length);
    expect(snap.sessions).toHaveLength(1);
    expect(snap.days[0]!.answered).toBe(20);
    // Log + backup of the exact previous state.
    expect(result.log).toMatchObject({ fromDataVersion: 'v1 (1,384-entry database)', toDataVersion: kb.dataVersion, archivedReviews: 6, activeEntries: index.entries.length });
    const backup = snap.archive!.find((a) => a.key === result.log!.backupKey)!;
    expect((backup.stores as { records: ReviewRecord[] }).records).toHaveLength(20);
    const restoreFile = await store.backupExport(backup.key);
    expect(restoreFile.stores.records).toEqual(expect.arrayContaining(reviews));
    expect(restoreFile.stores.mistakes).toHaveLength(mistakes.length);
  });

  it('maps the diagnostic baseline onto the new groups', async () => {
    const { store } = await learnerStore();
    await store.reconcile(SET);
    // v1's single 'phrasal-verb' group covered every multi-word verb, so its score seeds all three verb groups.
    expect((await store.getSettings()).topicBaseline).toEqual({ preposition: 0.7, collocation: 0.6, 'phrasal-verb': 0.5, 'prepositional-verb': 0.5, 'phrasal-prepositional-verb': 0.5 });
    expect(migrateTopicBaseline({ 'phrasal-verb': 0.4, 'prepositional-verb': 0.9 })).toEqual({ 'phrasal-verb': 0.4, 'prepositional-verb': 0.9, 'phrasal-prepositional-verb': 0.4 });
  });

  it('is idempotent: running again, or reloading, changes nothing and imports nothing twice', async () => {
    const { store, factory } = await learnerStore();
    await store.reconcile(SET);
    const before = await store.snapshot();
    expect((await store.reconcile(SET)).changed).toBe(false);
    store.db.close();
    const reopened = await Store.open(factory, DB_NAME, () => T0 + 1000);
    expect((await reopened.reconcile(SET)).changed).toBe(false);
    const after = await reopened.snapshot();
    expect(after.records).toEqual(before.records);
    expect(after.archive).toEqual(before.archive);
    expect(after.migrations).toHaveLength(1);
  });

  it('restores archived progress if its entry becomes active again', async () => {
    const { store } = await learnerStore();
    await store.reconcile(SET);
    const back = new Set([...SET.activeIds, 'F-0062']);
    const r = await store.reconcile({ ...SET, dataVersion: 'test+restore', activeIds: back });
    expect(r.log).toMatchObject({ restoredReviews: 1, archivedReviews: 0 });
    const snap = await store.snapshot();
    expect(snap.records.some((x) => x.entryId === 'F-0062')).toBe(true);
    expect(snap.archive!.some((a) => a.key === 'review:F-0062')).toBe(false);
  });

  it('carries a merged duplicate to its new entry only when that is unambiguous', async () => {
    const factory = new IDBFactory();
    await v1Database(factory, { reviews: [rec('D-0161')], responses: [], mistakes: [] });
    const store = await Store.open(factory, DB_NAME, () => T0);
    const r = await store.reconcile(SET);
    expect(r.log!.carried).toEqual([{ from: 'D-0161', to: 'E-0110' }]);
    const snap = await store.snapshot();
    expect(snap.records.map((x) => x.entryId)).toEqual(['E-0110']);
    expect(snap.archive!.some((a) => a.key === 'review:D-0161')).toBe(true); // original kept too

    // Both had progress: nothing is merged automatically.
    const f2 = new IDBFactory();
    await v1Database(f2, { reviews: [rec('D-0161'), rec('E-0110', false)], responses: [], mistakes: [] });
    const s2 = await Store.open(f2, DB_NAME, () => T0);
    const r2 = await s2.reconcile(SET);
    expect(r2.log!.carried).toEqual([]);
    const snap2 = await s2.snapshot();
    expect(snap2.records).toEqual([rec('E-0110', false)]);
  });

  it('a fresh install needs no backup and logs nothing', async () => {
    const store = await Store.open(new IDBFactory(), DB_NAME, () => T0);
    const r = await store.reconcile(SET);
    expect(r.log!.backupKey).toBeNull();
    expect((await store.snapshot()).migrations).toEqual([]);
  });

  it('every v1 entry with progress is either kept or archived', () => {
    const retired = new Set(kb.retired.map((x) => x.id));
    // A reference-only (held) row is still in the database; its progress is archived, never deleted.
    for (const e of legacyKb().entries) expect(index.activeIds.has(e.id) || retired.has(e.id) || !!index.byId.get(e.id)?.held, e.id).toBe(true);
  });
});

describe('v2 (filtered database) -> PSF database migration', () => {
  it('keeps every v2 record and restores progress v2 had archived', async () => {
    const { store, reviews } = await learnerStore();
    const v2 = activeSet(createIndex({ ...v2Kb(), questions: [] })); // v2 stored no question bank
    const first = await store.reconcile(v2);
    expect(first.log!.archivedReviews).toBe(9);
    const r = await store.reconcile(SET);
    expect(r.log).toMatchObject({ fromDataVersion: v2.dataVersion, toDataVersion: kb.dataVersion, archivedReviews: 0, restoredReviews: 3 });
    const snap = await store.snapshot();
    expect(snap.records).toHaveLength(14);
    for (const id of ['D-0027', 'D-0066', 'D-0155']) expect(snap.records.find((x) => x.entryId === id)).toEqual(reviews.find((x) => x.entryId === id));
    expect(snap.archive!.filter((a) => a.kind === 'review').map((a) => a.entryId).sort()).toEqual(['F-0062', 'F-0120', 'H-0016', 'H-0050', 'I-0005', 'L-0037']);
  });

  it('every entry active in v2 is still active', () => {
    // …except rows that are now reference-only because no blank in them needs a preposition.
    for (const e of v2Kb().entries) if (!e.held && !index.byId.get(e.id)?.held) expect(index.activeIds.has(e.id), e.id).toBe(true);
  });
});

describe('progress files across versions', () => {
  it('a v2 export carries the archive and round-trips', async () => {
    const { store } = await learnerStore();
    await store.reconcile(SET);
    const data = await store.exportProgress(kb.dataVersion);
    expect(data.version).toBe(2);
    const other = await Store.open(new IDBFactory(), DB_NAME, () => T0);
    await other.importProgress(JSON.parse(JSON.stringify(data)));
    expect((await other.reconcile(SET)).changed).toBe(true); // re-checked against this database, nothing to move
    const snap = await other.snapshot();
    expect(snap.records).toHaveLength(14);
    expect(snap.archive!.filter((a) => a.kind === 'review')).toHaveLength(6);
  });

  it('a v1 export (or the pre-migration backup) is migrated on import', async () => {
    const { store } = await learnerStore();
    const r = await store.reconcile(SET);
    const v1File = await store.backupExport(r.log!.backupKey!);
    expect(v1File.version).toBe(1);
    const other = await Store.open(new IDBFactory(), DB_NAME, () => T0);
    await other.importProgress(JSON.parse(JSON.stringify(v1File)));
    expect((await other.snapshot()).records).toHaveLength(20);
    await other.reconcile(SET);
    const snap = await other.snapshot();
    expect(snap.records).toHaveLength(14);
    expect(snap.archive!.filter((a) => a.kind === 'review')).toHaveLength(6);
  });
});
