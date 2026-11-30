import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { ImportError, openDatabase, Store, StorageError, validateExport } from '../src/core/store/db.ts';
import { createIndex } from '../src/core/engine/kb.ts';
import { buildQuestion } from '../src/core/engine/questions.ts';
import { addDays } from '../src/core/engine/srs.ts';
import type { SessionRecord } from '../src/core/types.ts';
import { committedKb } from './helpers.ts';

const index = createIndex(committedKb());
const T0 = new Date('2026-11-02T10:00:00').getTime();
const q = buildQuestion(index, 'A-0084|blank-typed|e1')!;
const q2 = buildQuestion(index, 'A-0198|blank-typed|e1')!;

const session = (id: string, n = 3): SessionRecord => ({ id, mode: 'quick', startedAt: T0, finishedAt: null, questionIds: [q.id, q2.id, q.id].slice(0, n), answered: 0, correct: 0, seed: 1, results: Array(n).fill(null), feedback: 'immediate' });

async function fresh() {
  const factory = new IDBFactory();
  const store = await Store.open(factory, 'pcpv-test', () => T0);
  return { factory, store };
}

describe('persistence', () => {
  it('surfaces a missing IndexedDB instead of silently using memory', async () => {
    await expect(openDatabase(undefined)).rejects.toBeInstanceOf(StorageError);
  });

  it('progress survives closing and reopening the database', async () => {
    const { factory, store } = await fresh();
    await store.saveSession(session('s1'));
    await store.recordAnswer({ sessionId: 's1', index: 0, question: q, evaluation: { verdict: 'correct', given: 'of' }, ms: 4000, now: T0 });
    store.db.close();
    const reopened = await Store.open(factory, 'pcpv-test', () => T0);
    const snap = await reopened.snapshot();
    expect(snap.records).toHaveLength(1);
    expect(snap.records[0]!.reps).toBe(1);
    expect(snap.responses).toHaveLength(1);
    expect(snap.days[0]!.answered).toBe(1);
    expect(snap.sessions[0]!.results[0]).toEqual({ verdict: 'correct', given: 'of' });
  });

  it('records an answer exactly once even if submitted twice', async () => {
    const { store } = await fresh();
    await store.saveSession(session('s1'));
    const input = { sessionId: 's1', index: 0, question: q, evaluation: { verdict: 'incorrect' as const, given: 'at' }, ms: 4000, now: T0 };
    expect((await store.recordAnswer(input)).applied).toBe(true);
    expect((await store.recordAnswer(input)).applied).toBe(false);
    const snap = await store.snapshot();
    expect(snap.records[0]!.failures).toBe(1);
    expect(snap.mistakes).toHaveLength(1);
    expect(snap.mistakes[0]!.misses).toBe(1);
    expect(snap.days[0]!.answered).toBe(1);
  });

  it('accumulates across several sessions and days', async () => {
    const { store } = await fresh();
    for (let d = 0; d < 3; d++) {
      const id = `s${d}`;
      await store.saveSession(session(id, 2));
      await store.recordAnswer({ sessionId: id, index: 0, question: q, evaluation: { verdict: 'correct', given: 'of' }, ms: 1000, now: addDays(T0, d * 3) + 3600_000 });
      await store.recordAnswer({ sessionId: id, index: 1, question: q2, evaluation: { verdict: d === 1 ? 'incorrect' : 'correct', given: 'by' }, ms: 1000, now: addDays(T0, d * 3) + 3700_000 });
    }
    const snap = await store.snapshot();
    expect(snap.responses).toHaveLength(6);
    expect(snap.days).toHaveLength(3);
    const r1 = snap.records.find((r) => r.entryId === 'A-0084')!;
    expect(r1.successes).toBe(3);
    expect(r1.successDays).toHaveLength(3);
    expect(snap.records.find((r) => r.entryId === 'A-0198')!.failures).toBe(1);
  });

  it('export then import restores the same data', async () => {
    const { store } = await fresh();
    await store.saveSession(session('s1'));
    await store.recordAnswer({ sessionId: 's1', index: 0, question: q, evaluation: { verdict: 'incorrect', given: 'at' }, ms: 4000, now: T0 });
    const exported = JSON.parse(JSON.stringify(await store.exportProgress('test')));
    const other = (await fresh()).store;
    await other.importProgress(exported);
    const a = await store.snapshot();
    const b = await other.snapshot();
    expect(b).toEqual(a);
  });

  it('an invalid import leaves existing progress untouched', async () => {
    const { store } = await fresh();
    await store.saveSession(session('s1'));
    await store.recordAnswer({ sessionId: 's1', index: 0, question: q, evaluation: { verdict: 'correct', given: 'of' }, ms: 4000, now: T0 });
    const before = await store.snapshot();
    for (const bad of [null, 'text', { format: 'other' }, { format: 'pcpv-progress', version: 1, stores: { records: 'x' } }, { format: 'pcpv-progress', version: 1, stores: { settings: {}, records: [{ entryId: 1 }], mistakes: [], days: [], sessions: [], responses: [] } }]) {
      await expect(store.importProgress(bad)).rejects.toBeInstanceOf(ImportError);
    }
    expect(await store.snapshot()).toEqual(before);
  });

  it('rejects exports from a newer app version', () => {
    expect(() => validateExport({ format: 'pcpv-progress', version: 99, stores: {} })).toThrow(ImportError);
  });

  it('reset only happens with the explicit confirmation word', async () => {
    const { store } = await fresh();
    await store.saveSession(session('s1'));
    await store.recordAnswer({ sessionId: 's1', index: 0, question: q, evaluation: { verdict: 'correct', given: 'of' }, ms: 4000, now: T0 });
    await expect(store.resetProgress('yes')).rejects.toBeInstanceOf(StorageError);
    expect((await store.snapshot()).records).toHaveLength(1);
    await store.resetProgress('RESET');
    expect((await store.snapshot()).records).toHaveLength(0);
  });

  it('runs the schema migration on a brand-new database and keeps settings defaults', async () => {
    const { store } = await fresh();
    expect([...store.db.objectStoreNames].sort()).toEqual(['archive', 'days', 'meta', 'mistakes', 'responses', 'reviews', 'sessions']);
    const s = await store.getSettings();
    expect(s.planDays).toBe(75);
    await store.saveSettings({ ...s, planDays: 50 });
    expect((await store.getSettings()).planDays).toBe(50);
  });

  it('refuses to record an answer for an unknown session', async () => {
    const { store } = await fresh();
    await expect(store.recordAnswer({ sessionId: 'nope', index: 0, question: q, evaluation: { verdict: 'correct', given: 'of' }, ms: 1, now: T0 })).rejects.toBeInstanceOf(StorageError);
    expect((await store.snapshot()).responses).toHaveLength(0);
  });

  it('flagging a question persists it', async () => {
    const { store } = await fresh();
    await store.flagQuestion(q.id);
    expect((await store.getSettings()).flaggedQuestions).toEqual([q.id]);
  });
});

describe('voiding a reported question', () => {
  it('removes its effect and rebuilds the schedule from the remaining answers', async () => {
    const { store } = await fresh();
    await store.saveSession(session('s1'));
    await store.recordAnswer({ sessionId: 's1', index: 0, question: q, evaluation: { verdict: 'correct', given: 'of' }, ms: 1000, now: T0 });
    await store.recordAnswer({ sessionId: 's1', index: 2, question: q, evaluation: { verdict: 'incorrect', given: 'at' }, ms: 1000, now: T0 + 60_000 });
    let snap = await store.snapshot();
    expect(snap.mistakes).toHaveLength(1);
    expect(snap.records[0]!.failures).toBe(1);
    const rebuilt = await store.voidResponse('s1:2', (id) => buildQuestion(index, id, 1));
    snap = await store.snapshot();
    expect(rebuilt!.failures).toBe(0);
    expect(snap.records[0]!.successes).toBe(1);
    expect(snap.mistakes).toHaveLength(0);
    expect(snap.days[0]!.answered).toBe(1);
    expect(snap.sessions[0]!.results[2]!.verdict).toBe('ungraded');
    expect(snap.responses.find((r) => r.key === 's1:2')!.voided).toBe(true);
  });
});
