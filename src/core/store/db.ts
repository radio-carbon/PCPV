// IndexedDB persistence. Every write that changes learner progress happens inside one
// transaction, so a failure leaves the previous state intact. There is deliberately no
// in-memory fallback: if storage is unavailable the app says so.
import type { ArchiveRecord, DayRecord, MigrationLogEntry, MistakeRecord, ResponseRecord, ReviewRecord, SessionRecord, Settings, Topic } from '../types.ts';
import { applyAnswer, replayEntry, type AnswerInput } from '../engine/progress.ts';
import type { Question } from '../types.ts';
import { dayKey } from '../engine/srs.ts';
import type { KbIndex } from '../engine/kb.ts';

export const DB_NAME = 'pcpv';
/** Bump together with a new entry in MIGRATIONS. */
export const DB_VERSION = 2;
export const EXPORT_FORMAT = 'pcpv-progress';
/** 2 adds the archive store (progress on entries that left the active database). */
export const EXPORT_VERSION = 2;

const STORES = ['reviews', 'responses', 'sessions', 'mistakes', 'days', 'meta', 'archive'] as const;
type StoreName = (typeof STORES)[number];

/** Schema migrations, keyed by the version they upgrade to. */
const MIGRATIONS: Record<number, (db: IDBDatabase, tx: IDBTransaction) => void> = {
  1: (db) => {
    db.createObjectStore('reviews', { keyPath: 'entryId' });
    const responses = db.createObjectStore('responses', { keyPath: 'key' });
    responses.createIndex('entryId', 'entryId');
    responses.createIndex('sessionId', 'sessionId');
    responses.createIndex('t', 't');
    db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('startedAt', 'startedAt');
    db.createObjectStore('mistakes', { keyPath: 'id' }).createIndex('entryId', 'entryId');
    db.createObjectStore('days', { keyPath: 'day' });
    db.createObjectStore('meta', { keyPath: 'key' });
  },
  // v2: the filtered preposition database. Progress on entries that are no longer active is
  // moved here by Store.reconcile (never deleted), together with a pre-migration backup.
  2: (db) => {
    db.createObjectStore('archive', { keyPath: 'key' }).createIndex('kind', 'kind');
  },
};

/** What the store needs to know about the knowledge base to reconcile progress with it. */
export interface ActiveSet {
  dataVersion: string;
  activeIds: ReadonlySet<string>;
  /** Retired duplicate -> the active entry that carries its content now. */
  mergedInto: ReadonlyMap<string, string>;
}

export function activeSet(index: KbIndex): ActiveSet {
  return {
    dataVersion: index.kb.dataVersion,
    activeIds: index.activeIds,
    mergedInto: new Map(index.kb.retired.filter((r) => r.mergedInto).map((r) => [r.id, r.mergedInto!])),
  };
}

export interface KbState {
  dataVersion: string;
  activeEntries: number;
  reconciledAt: number;
}

export interface ReconcileResult {
  changed: boolean;
  log: MigrationLogEntry | null;
}

/** v1 stored topics "phrasal-verb"/"usage"; the diagnostic baseline maps onto the new groups. */
export function migrateTopicBaseline(b: Record<string, number | undefined>): Partial<Record<Topic, number>> {
  const out: Partial<Record<Topic, number>> = {};
  for (const t of ['preposition', 'collocation', 'phrasal-verb', 'prepositional-verb', 'phrasal-prepositional-verb', 'sentence-construction'] as Topic[]) if (typeof b[t] === 'number') out[t] = b[t];
  // v1 had one "phrasal-verb" topic for every multi-word verb.
  const pv = b['phrasal-verb'];
  if (typeof pv === 'number') {
    out['prepositional-verb'] ??= pv;
    out['phrasal-prepositional-verb'] ??= pv;
  }
  return out;
}

export class StorageError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'StorageError';
  }
}

export function defaultSettings(now: number): Settings {
  return {
    planDays: 75,
    planStart: dayKey(now),
    minutesPerDay: 30,
    feedback: 'immediate',
    newPerDayOverride: null,
    includeSupplementary: true,
    diagnosticDone: false,
    onboarded: false,
    quickLength: 5,
    masteryMinSessions: 3,
    masteryMinFormats: 2,
    masteryMinIntervalDays: 21,
    reducedMotion: 'system',
    flaggedQuestions: [],
    topicBaseline: {},
  };
}

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new StorageError('Transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new StorageError('Transaction failed'));
  });

export function openDatabase(factory: IDBFactory | undefined = globalThis.indexedDB, name = DB_NAME): Promise<IDBDatabase> {
  if (!factory) return Promise.reject(new StorageError('This browser does not provide IndexedDB, so progress cannot be saved.'));
  return new Promise((resolve, reject) => {
    let open: IDBOpenDBRequest;
    try {
      open = factory.open(name, DB_VERSION);
    } catch (e) {
      reject(new StorageError('The browser refused to open local storage (private mode or blocked site data?).', e));
      return;
    }
    open.onupgradeneeded = (ev) => {
      const db = open.result;
      const tx = open.transaction!;
      for (let v = ev.oldVersion + 1; v <= DB_VERSION; v++) MIGRATIONS[v]?.(db, tx);
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(new StorageError('Could not open local storage.', open.error));
    open.onblocked = () => reject(new StorageError('Storage is locked by another open PCPV tab. Close other tabs and reload.'));
  });
}

export interface Snapshot {
  settings: Settings;
  records: ReviewRecord[];
  mistakes: MistakeRecord[];
  days: DayRecord[];
  sessions: SessionRecord[];
  responses: ResponseRecord[];
  /** Archived progress and pre-migration backups (absent in version-1 exports). */
  archive?: ArchiveRecord[];
  migrations?: MigrationLogEntry[];
}

export interface ProgressExport {
  format: typeof EXPORT_FORMAT;
  version: number;
  exportedAt: string;
  dataVersion: string;
  stores: Snapshot;
}

export class Store {
  readonly db: IDBDatabase;
  private readonly clock: () => number;

  constructor(db: IDBDatabase, clock: () => number = Date.now) {
    this.db = db;
    this.clock = clock;
  }

  static async open(factory?: IDBFactory, name?: string, clock?: () => number): Promise<Store> {
    return new Store(await openDatabase(factory, name), clock);
  }

  private tx(stores: StoreName[], mode: IDBTransactionMode = 'readonly') {
    try {
      return this.db.transaction(stores, mode);
    } catch (e) {
      throw new StorageError('Local storage is unavailable.', e);
    }
  }

  async getAll<T>(store: StoreName): Promise<T[]> {
    return req(this.tx([store]).objectStore(store).getAll()) as Promise<T[]>;
  }

  async get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
    return req(this.tx([store]).objectStore(store).get(key)) as Promise<T | undefined>;
  }

  async getSettings(): Promise<Settings> {
    const row = await this.get<{ key: string; value: Settings }>('meta', 'settings');
    return { ...defaultSettings(this.clock()), ...(row?.value ?? {}) };
  }

  async saveSettings(settings: Settings): Promise<void> {
    const tx = this.tx(['meta'], 'readwrite');
    tx.objectStore('meta').put({ key: 'settings', value: settings });
    await done(tx);
  }

  async snapshot(): Promise<Snapshot> {
    const [settings, records, mistakes, days, sessions, responses, archive, migrations] = await Promise.all([
      this.getSettings(),
      this.getAll<ReviewRecord>('reviews'),
      this.getAll<MistakeRecord>('mistakes'),
      this.getAll<DayRecord>('days'),
      this.getAll<SessionRecord>('sessions'),
      this.getAll<ResponseRecord>('responses'),
      this.getAll<ArchiveRecord>('archive'),
      this.get<{ key: string; value: MigrationLogEntry[] }>('meta', 'migrations'),
    ]);
    return { settings, records, mistakes, days, sessions, responses, archive, migrations: migrations?.value ?? [] };
  }

  /**
   * Brings stored progress in line with the knowledge base, once per database version.
   *
   * - Review records and mistakes on entries that are no longer active move to the archive
   *   store (never deleted); answers, sessions and day records stay where they are as history.
   * - Archived progress whose entry is active again is restored.
   * - A merged duplicate's record moves to the entry it was merged into, only when that entry
   *   has no record of its own (anything ambiguous stays archived).
   * - Before anything changes, a full copy of the learner stores is saved as a backup record.
   * - Everything happens in one transaction; counts are verified before it commits, so a
   *   failure leaves the previous state untouched. Running it again for the same version is a no-op.
   */
  async reconcile(set: ActiveSet, force = false): Promise<ReconcileResult> {
    const now = this.clock();
    const tx = this.tx([...STORES], 'readwrite');
    const os = (n: StoreName) => tx.objectStore(n);
    const finished = done(tx);
    const stateRow = (await req(os('meta').get('kbState'))) as { value: KbState } | undefined;
    if (stateRow?.value.dataVersion === set.dataVersion && !force) {
      await finished;
      return { changed: false, log: null };
    }
    const [reviews, mistakes, archived, responses, sessions, days, settingsRow, logRow] = await Promise.all([
      req(os('reviews').getAll()) as Promise<ReviewRecord[]>,
      req(os('mistakes').getAll()) as Promise<MistakeRecord[]>,
      req(os('archive').getAll()) as Promise<ArchiveRecord[]>,
      req(os('responses').getAll()) as Promise<ResponseRecord[]>,
      req(os('sessions').getAll()) as Promise<SessionRecord[]>,
      req(os('days').getAll()) as Promise<DayRecord[]>,
      req(os('meta').get('settings')) as Promise<{ key: string; value: Settings } | undefined>,
      req(os('meta').get('migrations')) as Promise<{ key: string; value: MigrationLogEntry[] } | undefined>,
    ]);
    const from = stateRow?.value.dataVersion ?? (reviews.length || responses.length ? 'v1 (1,384-entry database)' : null);
    const active = (id: string) => set.activeIds.has(id);
    const reason = `Not in the active database ${set.dataVersion}`;

    const reviewIds = new Set(reviews.map((r) => r.entryId));
    const archiveReviews = reviews.filter((r) => !active(r.entryId));
    const archiveMistakes = mistakes.filter((m) => !active(m.entryId));
    const carried: { from: string; to: string }[] = [];
    for (const r of archiveReviews) {
      const to = set.mergedInto.get(r.entryId);
      if (to && active(to) && !reviewIds.has(to) && !carried.some((c) => c.to === to)) carried.push({ from: r.entryId, to });
    }
    const mistakeIds = new Set(mistakes.map((m) => m.id));
    const restoreReviews = archived.filter((a) => a.kind === 'review' && a.review && active(a.review.entryId) && !reviewIds.has(a.review.entryId) && !carried.some((c) => c.to === a.review!.entryId));
    const restoreMistakes = archived.filter((a) => a.kind === 'mistake' && a.mistake && active(a.mistake.entryId) && !mistakeIds.has(a.mistake.id));
    const settings = settingsRow?.value;
    const baseline = settings ? migrateTopicBaseline(settings.topicBaseline as Record<string, number | undefined>) : null;
    const settingsChange = !!settings && JSON.stringify(baseline) !== JSON.stringify(settings.topicBaseline);
    const changes = archiveReviews.length + archiveMistakes.length + restoreReviews.length + restoreMistakes.length + (settingsChange ? 1 : 0);

    let backupKey: string | null = null;
    if (changes > 0 || (from !== null && (reviews.length || responses.length))) {
      // Full pre-migration copy (the learner stores, in export shape) so the old state can always be recovered.
      backupKey = `backup:${new Date(now).toISOString()}`;
      const meta = (await req(os('meta').getAll())) as { key: string; value: unknown }[];
      const backup: ArchiveRecord = {
        key: backupKey,
        kind: 'backup',
        archivedAt: now,
        reason: `Before reconciling with database ${set.dataVersion}`,
        fromDataVersion: from ?? 'unknown',
        toDataVersion: set.dataVersion,
        stores: { settings: settings ?? defaultSettings(now), records: reviews, mistakes, days, sessions, responses, meta },
      };
      os('archive').put(backup);
    }
    const base = { archivedAt: now, reason, fromDataVersion: from ?? 'unknown', toDataVersion: set.dataVersion };
    for (const r of archiveReviews) {
      os('archive').put({ ...base, key: `review:${r.entryId}`, kind: 'review', entryId: r.entryId, review: r });
      os('reviews').delete(r.entryId);
    }
    for (const c of carried) {
      const r = archiveReviews.find((x) => x.entryId === c.from)!;
      os('reviews').put({ ...r, entryId: c.to });
    }
    for (const m of archiveMistakes) {
      os('archive').put({ ...base, key: `mistake:${m.id}`, kind: 'mistake', entryId: m.entryId, mistake: m });
      os('mistakes').delete(m.id);
    }
    for (const a of restoreReviews) {
      os('reviews').put(a.review!);
      os('archive').delete(a.key);
    }
    for (const a of restoreMistakes) {
      os('mistakes').put(a.mistake!);
      os('archive').delete(a.key);
    }
    if (settings && settingsChange) os('meta').put({ key: 'settings', value: { ...settings, topicBaseline: baseline } });

    // Verify before committing: every record is accounted for, nothing was lost or duplicated.
    const expectReviews = reviews.length - archiveReviews.length + carried.length + restoreReviews.length;
    const expectMistakes = mistakes.length - archiveMistakes.length + restoreMistakes.length;
    const [nReviews, nMistakes, nResponses, stray] = await Promise.all([
      req(os('reviews').count()),
      req(os('mistakes').count()),
      req(os('responses').count()),
      req(os('reviews').getAllKeys()) as Promise<IDBValidKey[]>,
    ]);
    const problems: string[] = [];
    if (nReviews !== expectReviews) problems.push(`review records ${nReviews} ≠ expected ${expectReviews}`);
    if (nMistakes !== expectMistakes) problems.push(`mistakes ${nMistakes} ≠ expected ${expectMistakes}`);
    if (nResponses !== responses.length) problems.push('answer history changed');
    if (stray.some((k) => !active(String(k)))) problems.push('an inactive entry is still in the review queue');
    if (problems.length) {
      tx.abort();
      await finished.catch(() => undefined);
      throw new StorageError(`Database migration stopped; nothing was changed (${problems.join('; ')}).`);
    }
    const log: MigrationLogEntry = {
      at: now,
      fromDataVersion: from,
      toDataVersion: set.dataVersion,
      activeEntries: set.activeIds.size,
      archivedReviews: archiveReviews.length,
      archivedMistakes: archiveMistakes.length,
      restoredReviews: restoreReviews.length,
      restoredMistakes: restoreMistakes.length,
      carried,
      backupKey,
    };
    os('meta').put({ key: 'kbState', value: { dataVersion: set.dataVersion, activeEntries: set.activeIds.size, reconciledAt: now } satisfies KbState });
    // A brand-new, empty store has nothing to report.
    if (from !== null || changes > 0) os('meta').put({ key: 'migrations', value: [...(logRow?.value ?? []), log] });
    await finished;
    return { changed: true, log };
  }

  /** A pre-migration backup as a version-1 progress export (the exact state before the migration). */
  async backupExport(key: string): Promise<ProgressExport> {
    const row = await this.get<ArchiveRecord>('archive', key);
    if (!row || row.kind !== 'backup' || !row.stores) throw new StorageError(`Backup ${key} not found.`);
    const st = row.stores as Snapshot;
    return { format: EXPORT_FORMAT, version: 1, exportedAt: new Date(row.archivedAt).toISOString(), dataVersion: row.fromDataVersion, stores: { settings: st.settings, records: st.records, mistakes: st.mistakes, days: st.days, sessions: st.sessions, responses: st.responses } };
  }

  async saveSession(s: SessionRecord): Promise<void> {
    const tx = this.tx(['sessions'], 'readwrite');
    tx.objectStore('sessions').put(s);
    await done(tx);
  }

  /**
   * Records one answer and everything it changes. Idempotent: answering the same
   * session index twice is ignored, so progress is applied exactly once.
   */
  async recordAnswer(input: AnswerInput): Promise<{ applied: boolean; record?: ReviewRecord; session?: SessionRecord }> {
    const tx = this.tx(['reviews', 'responses', 'mistakes', 'days', 'sessions', 'meta'], 'readwrite');
    const os = (n: StoreName) => tx.objectStore(n);
    const key = `${input.sessionId}:${input.index}`;
    const finished = done(tx);
    const existing = await req(os('responses').get(key));
    if (existing) {
      await finished;
      return { applied: false };
    }
    const [record, mistakes, day, session, settingsRow] = await Promise.all([
      req(os('reviews').get(input.question.entryId)) as Promise<ReviewRecord | undefined>,
      req(os('mistakes').index('entryId').getAll(input.question.entryId)) as Promise<MistakeRecord[]>,
      req(os('days').get(dayKey(input.now))) as Promise<DayRecord | undefined>,
      req(os('sessions').get(input.sessionId)) as Promise<SessionRecord | undefined>,
      req(os('meta').get('settings')) as Promise<{ value: Settings } | undefined>,
    ]);
    if (!session) {
      tx.abort();
      await finished.catch(() => undefined);
      throw new StorageError(`Session ${input.sessionId} not found`);
    }
    const settings = { ...defaultSettings(input.now), ...(settingsRow?.value ?? {}) };
    const result = applyAnswer({ record, mistakes, day, settings }, input);
    os('responses').put(result.response);
    if (result.record) os('reviews').put(result.record);
    for (const m of result.mistakes) os('mistakes').put(m);
    os('days').put(result.day);
    const results = [...session.results];
    results[input.index] = { verdict: input.evaluation.verdict, given: input.evaluation.given };
    const updated: SessionRecord = {
      ...session,
      results,
      answered: results.filter(Boolean).length,
      correct: results.filter((r) => r?.verdict === 'correct').length,
    };
    os('sessions').put(updated);
    await finished;
    return { applied: true, record: result.record, session: updated };
  }

  async finishSession(id: string): Promise<SessionRecord | undefined> {
    const tx = this.tx(['sessions'], 'readwrite');
    const finished = done(tx);
    const s = (await req(tx.objectStore('sessions').get(id))) as SessionRecord | undefined;
    if (s && !s.finishedAt) tx.objectStore('sessions').put({ ...s, finishedAt: this.clock() });
    await finished;
    return s ? { ...s, finishedAt: s.finishedAt ?? this.clock() } : undefined;
  }

  async exportProgress(dataVersion: string): Promise<ProgressExport> {
    return { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date(this.clock()).toISOString(), dataVersion, stores: await this.snapshot() };
  }

  /** Replaces all progress with an export, atomically. Invalid input never touches existing data. */
  async importProgress(data: unknown): Promise<{ counts: Record<string, number> }> {
    const parsed = validateExport(data);
    const tx = this.tx([...STORES], 'readwrite');
    const finished = done(tx);
    for (const s of STORES) tx.objectStore(s).clear();
    const st = parsed.stores;
    // No kbState is written: the next reconcile() maps the imported progress onto the current database.
    tx.objectStore('meta').put({ key: 'settings', value: st.settings });
    for (const r of st.archive ?? []) tx.objectStore('archive').put(r);
    if (st.migrations?.length) tx.objectStore('meta').put({ key: 'migrations', value: st.migrations });
    for (const r of st.records) tx.objectStore('reviews').put(r);
    for (const r of st.responses) tx.objectStore('responses').put(r);
    for (const r of st.sessions) tx.objectStore('sessions').put(r);
    for (const r of st.mistakes) tx.objectStore('mistakes').put(r);
    for (const r of st.days) tx.objectStore('days').put(r);
    await finished;
    return { counts: { reviews: st.records.length, responses: st.responses.length, sessions: st.sessions.length, mistakes: st.mistakes.length, days: st.days.length } };
  }

  /** Deletes all learner progress. Callers must obtain explicit confirmation first. */
  async resetProgress(confirmation: string): Promise<void> {
    if (confirmation !== 'RESET') throw new StorageError('Reset requires the confirmation word RESET.');
    const tx = this.tx([...STORES], 'readwrite');
    for (const s of STORES) tx.objectStore(s).clear();
    await done(tx);
  }

  /**
   * Voids a recorded answer (question reported as faulty) and rebuilds that entry's
   * review record and mistakes by replaying its remaining responses.
   */
  async voidResponse(key: string, rebuild: (questionId: string) => Question | null): Promise<ReviewRecord | undefined> {
    const tx = this.tx(['reviews', 'responses', 'mistakes', 'days', 'sessions', 'meta'], 'readwrite');
    const os = (n: StoreName) => tx.objectStore(n);
    const finished = done(tx);
    const resp = (await req(os('responses').get(key))) as ResponseRecord | undefined;
    if (!resp || resp.voided) {
      await finished;
      return undefined;
    }
    const [all, settingsRow, day, session] = await Promise.all([
      req(os('responses').index('entryId').getAll(resp.entryId)) as Promise<ResponseRecord[]>,
      req(os('meta').get('settings')) as Promise<{ value: Settings } | undefined>,
      req(os('days').get(dayKey(resp.t))) as Promise<DayRecord | undefined>,
      req(os('sessions').get(resp.sessionId)) as Promise<SessionRecord | undefined>,
    ]);
    const voided: ResponseRecord = { ...resp, voided: true, ungraded: true, correct: false };
    os('responses').put(voided);
    const settings = { ...defaultSettings(resp.t), ...(settingsRow?.value ?? {}) };
    const remaining = all.map((r) => (r.key === key ? voided : r));
    const { record, mistakes } = replayEntry(remaining, rebuild, settings);
    os('reviews').delete(resp.entryId);
    if (record) os('reviews').put(record);
    const old = (await req(os('mistakes').index('entryId').getAll(resp.entryId))) as MistakeRecord[];
    for (const m of old) os('mistakes').delete(m.id);
    for (const m of mistakes) os('mistakes').put(m);
    if (day && !resp.ungraded) {
      os('days').put({ ...day, answered: Math.max(0, day.answered - 1), correct: Math.max(0, day.correct - (resp.correct ? 1 : 0)) });
    }
    if (session) {
      const results = session.results.map((r, i) => (`${session.id}:${i}` === key && r ? { ...r, verdict: 'ungraded' as const } : r));
      os('sessions').put({ ...session, results, correct: results.filter((r) => r?.verdict === 'correct').length });
    }
    await finished;
    return record;
  }

  async unflagQuestion(questionId: string): Promise<Settings> {
    const s = await this.getSettings();
    s.flaggedQuestions = s.flaggedQuestions.filter((x) => x !== questionId);
    await this.saveSettings(s);
    return s;
  }

  async flagQuestion(questionId: string): Promise<Settings> {
    const s = await this.getSettings();
    if (!s.flaggedQuestions.includes(questionId)) s.flaggedQuestions = [...s.flaggedQuestions, questionId];
    await this.saveSettings(s);
    return s;
  }
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

/** Checks the shape of an export file before anything is written. */
export function validateExport(data: unknown): ProgressExport {
  if (!isObj(data)) throw new ImportError('The file is not a PCPV progress export (not a JSON object).');
  if (data.format !== EXPORT_FORMAT) throw new ImportError('The file is not a PCPV progress export (wrong format marker).');
  if (typeof data.version !== 'number' || data.version > EXPORT_VERSION) throw new ImportError(`Unsupported export version ${String(data.version)}.`);
  const st = data.stores;
  if (!isObj(st)) throw new ImportError('Export has no stores section.');
  for (const k of ['records', 'mistakes', 'days', 'sessions', 'responses']) if (!Array.isArray(st[k])) throw new ImportError(`Export is missing the "${k}" list.`);
  if (!isObj(st.settings)) throw new ImportError('Export is missing settings.');
  const check = (list: unknown[], name: string, fields: [string, string][]) => {
    list.forEach((x, i) => {
      if (!isObj(x)) throw new ImportError(`${name}[${i}] is not an object.`);
      for (const [f, t] of fields) if (typeof x[f] !== t) throw new ImportError(`${name}[${i}].${f} should be a ${t}.`);
    });
  };
  check(st.records as unknown[], 'records', [['entryId', 'string'], ['reps', 'number'], ['ease', 'number'], ['intervalDays', 'number']]);
  check(st.responses as unknown[], 'responses', [['key', 'string'], ['entryId', 'string'], ['correct', 'boolean'], ['t', 'number']]);
  check(st.sessions as unknown[], 'sessions', [['id', 'string'], ['mode', 'string'], ['startedAt', 'number']]);
  check(st.mistakes as unknown[], 'mistakes', [['id', 'string'], ['entryId', 'string'], ['misses', 'number']]);
  check(st.days as unknown[], 'days', [['day', 'string'], ['answered', 'number']]);
  for (const r of st.records as ReviewRecord[]) if (!Array.isArray(r.history)) throw new ImportError(`records ${r.entryId} has no history list.`);
  if (st.archive !== undefined) {
    if (!Array.isArray(st.archive)) throw new ImportError('Export archive is not a list.');
    check(st.archive as unknown[], 'archive', [['key', 'string'], ['kind', 'string']]);
  }
  return data as unknown as ProgressExport;
}
