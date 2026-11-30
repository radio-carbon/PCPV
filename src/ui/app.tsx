import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ArchiveRecord, DayRecord, Entry, KnowledgeBase, MigrationLogEntry, MistakeRecord, ModeId, ResponseRecord, ReviewRecord, SessionRecord, Settings } from '../core/types.ts';
import { createIndex, primaryTopic, type KbIndex } from '../core/engine/kb.ts';
import { activeSet, Store, StorageError, type Snapshot } from '../core/store/db.ts';
import { buildSession, isEligible, type BuildContext, type ModeConfig } from '../core/engine/session.ts';
import { MODES } from '../core/engine/modes.ts';
import { masteryState, policyFrom, type MasteryPolicy } from '../core/engine/mastery.ts';
import { graded } from '../core/engine/analytics.ts';
import { DAY } from '../core/engine/srs.ts';
import { planSummary, type PlanSummary } from '../core/engine/plan.ts';
import { isDueToday } from '../core/engine/srs.ts';
import { navigate, useRoute } from './router.ts';
import { Icon, type IconName } from './icons.tsx';
import { Loading } from './components.tsx';

export interface StartOptions extends ModeConfig {
  minutes?: number;
  feedback?: 'immediate' | 'end';
  marks?: number;
  negative?: number;
  label?: string;
}

interface AppState {
  index: KbIndex;
  store: Store;
  settings: Settings;
  records: Map<string, ReviewRecord>;
  mistakes: MistakeRecord[];
  days: DayRecord[];
  sessions: SessionRecord[];
  /** Answers on active entries, with the topic taken from the current database. */
  responses: ResponseRecord[];
  /** Every stored answer, including those on retired entries (session history). */
  allResponses: ResponseRecord[];
  /** Progress on entries that left the active database, and pre-migration backups. */
  archive: ArchiveRecord[];
  migrations: MigrationLogEntry[];
}

/** Accuracy the plan's review-load estimate uses: last 30 days if there is enough, else the diagnostic. */
function planAccuracy(state: AppState, now: number): number | null {
  const recent = graded(state.responses).filter((r) => r.t >= now - 30 * DAY);
  if (recent.length >= 20) return recent.filter((r) => r.correct).length / recent.length;
  const base = Object.values(state.settings.topicBaseline).filter((v): v is number => typeof v === 'number');
  return base.length ? base.reduce((a, b) => a + b, 0) / base.length : null;
}

/** Splits a snapshot into active statistics and history; never changes stored data. */
function fromSnapshot(index: KbIndex, snap: Snapshot) {
  const responses = snap.responses.flatMap((r) => {
    const e = index.activeIds.has(r.entryId) ? index.byId.get(r.entryId) : undefined;
    return e ? [{ ...r, topic: primaryTopic(e) }] : [];
  });
  return {
    settings: snap.settings,
    records: new Map(snap.records.filter((r) => index.activeIds.has(r.entryId)).map((r) => [r.entryId, r])),
    mistakes: snap.mistakes.filter((m) => index.activeIds.has(m.entryId)),
    days: snap.days,
    sessions: snap.sessions,
    responses,
    allResponses: snap.responses,
    archive: snap.archive ?? [],
    migrations: snap.migrations ?? [],
  };
}

export interface App extends AppState {
  refresh: () => Promise<void>;
  saveSettings: (patch: Partial<Settings>) => Promise<void>;
  start: (mode: ModeId, opts?: StartOptions) => Promise<string | null>;
  toast: (msg: string, bad?: boolean) => void;
  ctx: (seed?: number) => BuildContext;
  policy: MasteryPolicy;
  unresolved: Set<string>;
  eligible: Entry[];
  plan: PlanSummary;
  dueCount: number;
}

const Ctx = createContext<App | null>(null);
export const useApp = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
};

const newId = () => `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [toastMsg, setToast] = useState<{ msg: string; bad: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [mod, store] = await Promise.all([import('../data/pcpv-db.json'), Store.open()]);
        const kb = (mod as unknown as { default: KnowledgeBase }).default;
        const index = createIndex(kb);
        // Once per database version: archive progress on retired entries (with a backup first).
        await store.reconcile(activeSet(index));
        const snap = await store.snapshot();
        if (cancelled) return;
        void navigator.storage?.persist?.().catch(() => undefined);
        setState({ index, store, ...fromSnapshot(index, snap) });
      } catch (e) {
        setFatal(e instanceof StorageError ? e.message : `PCPV could not start: ${e instanceof Error ? e.message : String(e)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  useEffect(() => {
    if (!state) return;
    const m = state.settings.reducedMotion;
    if (m === 'system') delete document.documentElement.dataset.motion;
    else document.documentElement.dataset.motion = m === 'on' ? 'off' : 'on';
  }, [state?.settings.reducedMotion]);

  const refresh = useCallback(async () => {
    if (!state) return;
    try {
      // After an import the progress may come from another database version.
      await state.store.reconcile(activeSet(state.index));
      const snap = await state.store.snapshot();
      setState((s) => (s ? { ...s, ...fromSnapshot(s.index, snap) } : s));
    } catch (e) {
      setToast({ msg: `Could not read saved progress: ${String(e)}`, bad: true });
    }
  }, [state]);

  const app = useMemo<App | null>(() => {
    if (!state) return null;
    const policy = policyFrom(state.settings);
    const eligible = state.index.entries.filter((e) => isEligible(e, state.settings));
    const now = Date.now();
    const ctx = (seed = Math.floor(Math.random() * 2 ** 31)): BuildContext => ({ index: state.index, records: state.records, mistakes: state.mistakes, settings: state.settings, now: Date.now(), seed, topicBaseline: state.settings.topicBaseline });
    const eligibleIds = new Set(eligible.map((e) => e.id));
    const unresolved = new Set(state.mistakes.filter((m) => !m.resolved).map((m) => m.entryId));
    const eligibleRecords = [...state.records.values()].filter((r) => eligibleIds.has(r.entryId));
    return {
      ...state,
      policy,
      eligible,
      unresolved,
      plan: planSummary({ settings: state.settings, totalEntries: eligible.length, records: eligibleRecords, days: state.days, now, accuracy: planAccuracy(state, now), mastered: eligibleRecords.filter((r) => masteryState(r, policy, unresolved.has(r.entryId)) === 'mastered').length }),
      dueCount: eligibleRecords.filter((r) => isDueToday(r, now)).length,
      ctx,
      refresh,
      toast: (msg, bad = false) => setToast({ msg, bad }),
      saveSettings: async (patch) => {
        const next = { ...state.settings, ...patch };
        try {
          await state.store.saveSettings(next);
          setState((s) => (s ? { ...s, settings: next } : s));
        } catch (e) {
          setToast({ msg: `Settings were not saved: ${String(e)}`, bad: true });
        }
      },
      start: async (mode, opts = {}) => {
        const seed = Math.floor(Math.random() * 2 ** 31);
        const built = buildSession(mode, ctx(seed), opts);
        if (!built.ok) {
          setToast({ msg: built.reason, bad: true });
          return null;
        }
        const session: SessionRecord = {
          id: newId(),
          mode,
          startedAt: Date.now(),
          finishedAt: null,
          questionIds: built.questionIds,
          answered: 0,
          correct: 0,
          seed,
          results: built.questionIds.map(() => null),
          minutes: opts.minutes,
          feedback: opts.feedback ?? (mode === 'exam' ? 'end' : state.settings.feedback),
          config: { label: opts.label ?? MODES[mode].title, marks: opts.marks ?? 1, negative: opts.negative ?? 0 },
        };
        try {
          await state.store.saveSession(session);
        } catch (e) {
          setToast({ msg: `Could not start: progress storage failed (${String(e)}).`, bad: true });
          return null;
        }
        setState((s) => (s ? { ...s, sessions: [...s.sessions, session] } : s));
        navigate(`/session/${session.id}`);
        return session.id;
      },
    };
  }, [state, refresh]);

  if (fatal) return <Fatal message={fatal} />;
  if (!app) return <Loading label="Opening your lab" />;
  return (
    <Ctx.Provider value={app}>
      {children}
      {toastMsg && (
        <div className={`toast${toastMsg.bad ? ' bad' : ''}`} role={toastMsg.bad ? 'alert' : 'status'}>
          {toastMsg.msg}
        </div>
      )}
    </Ctx.Provider>
  );
}

function Fatal({ message }: { message: string }) {
  return (
    <main className="main">
      <div className="page page-narrow">
        <div className="panel strong stack lg" role="alert">
          <span className="eyebrow bad-text">Storage unavailable</span>
          <h1 className="title">PCPV can’t save progress in this browser right now.</h1>
          <p className="muted">{message}</p>
          <p className="muted">PCPV keeps all learning progress in this browser’s IndexedDB. It will not pretend to save progress in temporary memory. Try a normal (non-private) window, allow site data for this page, or close other PCPV tabs, then reload.</p>
          <button className="btn primary" onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    </main>
  );
}

const NAV: { path: string; label: string; icon: IconName; group: string }[] = [
  { path: '/', label: 'Dashboard', icon: 'home', group: 'Study' },
  { path: '/learn', label: 'Learn', icon: 'learn', group: 'Study' },
  { path: '/practice', label: 'Practice', icon: 'practice', group: 'Study' },
  { path: '/revision', label: 'Revision', icon: 'revision', group: 'Study' },
  { path: '/explore', label: 'PCPV Explorer', icon: 'explore', group: 'Library' },
  { path: '/notebook', label: 'Mistake Notebook', icon: 'notebook', group: 'Library' },
  { path: '/analytics', label: 'Analytics', icon: 'analytics', group: 'Progress' },
  { path: '/plan', label: 'Study Plan', icon: 'plan', group: 'Progress' },
  { path: '/settings', label: 'Settings & Data', icon: 'settings', group: 'Progress' },
];

const isActive = (current: string, path: string) => (path === '/' ? current === '/' : current === path || current.startsWith(`${path}/`));

function NavList({ current, onPick }: { current: string; onPick?: () => void }) {
  const app = useApp();
  const open = app.mistakes.filter((m) => !m.resolved).length;
  const groups = [...new Set(NAV.map((n) => n.group))];
  return (
    <nav className="nav" aria-label="Main">
      {groups.map((g) => (
        <div key={g} className="stack sm" style={{ gap: 2 }}>
          <span className="nav-label">{g}</span>
          {NAV.filter((n) => n.group === g).map((n) => (
            <a key={n.path} href={`#${n.path}`} aria-current={isActive(current, n.path) ? 'page' : undefined} onClick={onPick}>
              <Icon name={n.icon} />
              {n.label}
              {n.path === '/revision' && app.dueCount > 0 && <span className="count">{app.dueCount}</span>}
              {n.path === '/notebook' && open > 0 && <span className="count">{open}</span>}
            </a>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { path } = useRoute();
  const app = useApp();
  const [sheet, setSheet] = useState(false);
  const inSession = path.startsWith('/session/');
  const tabs = NAV.slice(0, 4);
  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="#/">
          <span className="brand-mark">P</span>
          <span>
            <span className="brand-name">PCPV</span>
            <span className="brand-sub" style={{ display: 'block' }}>Prepositions · Collocations · Phrasal verbs</span>
          </span>
        </a>
        <NavList current={path} />
        <div className="sidebar-foot">
          DB {app.index.kb.dataVersion}
          <br />
          {app.index.entries.length} entries · local-first
        </div>
      </aside>
      <header className="topbar">
        <a className="brand" href="#/">
          <span className="brand-mark" style={{ width: 32, height: 32 }}>P</span>
          <span className="brand-name">PCPV</span>
        </a>
        <span className="eyebrow">Day {app.plan.dayNumber} / {app.plan.planDays}</span>
      </header>
      <main className="main" id="main">{children}</main>
      {!inSession && (
        <nav className="tabbar" aria-label="Quick navigation">
          {tabs.map((t) => (
            <a key={t.path} href={`#${t.path}`} aria-current={isActive(path, t.path) ? 'page' : undefined}>
              <Icon name={t.icon} />
              {t.label}
            </a>
          ))}
          <button type="button" onClick={() => setSheet(true)} aria-haspopup="dialog" aria-expanded={sheet}>
            <Icon name="menu" />
            More
          </button>
        </nav>
      )}
      {sheet && (
        <>
          <div className="sheet-backdrop" onClick={() => setSheet(false)} />
          <div className="sheet" role="dialog" aria-modal="true" aria-label="All sections">
            <div className="row between" style={{ marginBottom: 8 }}>
              <span className="eyebrow">All sections</span>
              <button className="btn ghost sm" onClick={() => setSheet(false)} aria-label="Close menu">
                <Icon name="x" size={16} />
              </button>
            </div>
            <NavList current={path} onPick={() => setSheet(false)} />
          </div>
        </>
      )}
    </div>
  );
}
