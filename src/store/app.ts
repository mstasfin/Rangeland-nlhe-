/**
 * Application store. Engine logic stays in src/engine; this layer only holds
 * UI state, the active session (source of truth = its events), undo/redo
 * history and persistence wiring.
 */
import { create } from 'zustand';
import { HandSession, HandEvent, activeEvents } from '../engine/session';
import { PlayerProfile, builtinProfiles, PlayerObservation } from '../engine/profiles';
import { RangePreset, illustrativePresets } from '../engine/preflop';
import { BucketThresholds, DEFAULT_THRESHOLDS } from '../engine/buckets';
import { SolverReference } from '../engine/solver';
import { SkillState, TrainingAttempt } from '../engine/training';
import { FilterExpr } from '../engine/filters';
import { GameConfig, GAME_PRESETS } from '../engine/game';
import * as db from '../storage/db';
import { demoSession, uid } from '../engine/factory';

export type ColorMode = 'weight' | 'bucket' | 'action' | 'equity' | 'blockers';
export type Screen = 'dashboard' | 'workspace' | 'library' | 'equity' | 'profiles' | 'solver' | 'flops' | 'training' | 'settings';

export interface Settings {
  theme: 'dark' | 'light';
  colorblind: boolean;
  thresholds: BucketThresholds;
  floor: number;
  preflopFloor: number;
  mcSamples: number;
  seed: number;
  exactLimit: number;
  /** how random flops are drawn: real deal odds (22,100) or each of 1,755 classes equally */
  flopDrawMode: 'deal' | 'class';
  /** clicking a matrix cell opens a pop-up with its combos */
  comboPopup: boolean;
  /** number shown in each matrix cell */
  cellLabel: 'combos' | 'weight' | 'both';
  /** the matrix switches to the player who is next to act after every action */
  followAction: boolean;
  /** the user's own quick-select groups in the preflop chart editor */
  quickSelects?: { name: string; notation: string }[];
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark', colorblind: false, thresholds: DEFAULT_THRESHOLDS, floor: 0.01, preflopFloor: 0, mcSamples: 200000, seed: 12345, exactLimit: 3e7, flopDrawMode: 'deal', comboPopup: true, cellLabel: 'combos', followAction: true,
};

export interface FlopStudyEntry { id: string; status: 'new' | 'studying' | 'done'; notes: string; pioFile: string; updatedAt: number }

interface State {
  ready: boolean;
  storageError: boolean;
  screen: Screen;
  settings: Settings;
  profiles: PlayerProfile[];
  presets: RangePreset[];
  sessions: HandSession[];
  observations: PlayerObservation[];
  solverRefs: SolverReference[];
  attempts: TrainingAttempt[];
  skills: SkillState[];
  flopStudy: Record<string, FlopStudyEntry>;
  configs: GameConfig[];
  // workspace
  session: HandSession | null;
  past: HandSession[];
  future: HandSession[];
  cursor: number | null; // snapshot index (null = latest)
  viewPos: string | null;
  selClasses: number[];
  selCombo: number | null;
  /** bucket / sub-bucket highlight in the matrix for one position (keys: see drillMatches) */
  highlight: { pos: string; keys: string[] } | null;
  colorMode: ColorMode;
  filter: FilterExpr | null;
  hideFiltered: boolean;
  selectedEvent: string | null;
  toast: string | null;
  // actions
  init: () => Promise<void>;
  go: (s: Screen) => void;
  setSettings: (p: Partial<Settings>) => void;
  openSession: (s: HandSession) => void;
  updateSession: (fn: (s: HandSession) => HandSession, opts?: { undoable?: boolean }) => void;
  setEvents: (events: HandEvent[]) => void;
  undo: () => void;
  redo: () => void;
  deleteSession: (id: string) => Promise<void>;
  set: (p: Partial<State>) => void;
  notify: (msg: string) => void;
  saveProfile: (p: PlayerProfile) => void;
  deleteProfile: (id: string) => void;
  savePreset: (p: RangePreset) => void;
  deletePreset: (id: string) => void;
  saveObservation: (o: PlayerObservation) => void;
  deleteObservation: (id: string) => void;
  saveSolverRef: (r: SolverReference) => void;
  deleteSolverRef: (id: string) => void;
  recordAttempt: (a: TrainingAttempt, skill: SkillState) => void;
  saveFlopStudy: (e: FlopStudyEntry) => void;
  saveConfig: (c: GameConfig) => void;
  deleteConfig: (id: string) => void;
  reloadAll: () => Promise<void>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
const safe = (p: Promise<unknown>) => p.catch((e) => console.warn('storage error', e));

export const useApp = create<State>((set, get) => ({
  ready: false,
  storageError: false,
  screen: 'dashboard',
  settings: DEFAULT_SETTINGS,
  profiles: builtinProfiles(),
  presets: illustrativePresets(),
  sessions: [],
  observations: [],
  solverRefs: [],
  attempts: [],
  skills: [],
  flopStudy: {},
  configs: GAME_PRESETS,
  session: null,
  past: [],
  future: [],
  cursor: null,
  viewPos: null,
  selClasses: [],
  selCombo: null,
  highlight: null,
  colorMode: 'weight',
  filter: null,
  hideFiltered: false,
  selectedEvent: null,
  toast: null,

  init: async () => {
    try {
      await get().reloadAll();
      const activeId = await db.getKV<string | null>('activeSession', null);
      const screen = await db.getKV<Screen>('screen', 'dashboard');
      const s = activeId ? await db.loadSession(activeId) : null;
      set({ session: s, screen: s || screen !== 'workspace' ? screen : 'dashboard' });
    } catch (e) {
      console.warn('IndexedDB unavailable; running without persistence', e);
      set({ storageError: true });
    }
    set({ ready: true });
  },
  reloadAll: async () => {
    const settings = { ...DEFAULT_SETTINGS, ...(await db.getKV<Partial<Settings>>('settings', {})) };
    const userProfiles = await db.all<PlayerProfile>('profiles');
    const userPresets = await db.all<RangePreset>('ranges');
    let sessions = (await db.all<unknown>('sessions')).map((x) => { try { return db.migrateSession(x); } catch { return null; } }).filter(Boolean) as HandSession[];
    const seeded = await db.getKV<boolean>('demoSeeded', false);
    if (!seeded && sessions.length === 0) {
      const demo = demoSession();
      await db.saveSession(demo);
      await db.setKV('demoSeeded', true);
      sessions = [demo];
    }
    const flops = await db.all<FlopStudyEntry>('flopStudy');
    const userConfigs = await db.all<GameConfig>('configs');
    const builtinIds = new Set(builtinProfiles().map((p) => p.id));
    set({
      settings,
      profiles: [...builtinProfiles().map((p) => userProfiles.find((u) => u.id === p.id) ?? p), ...userProfiles.filter((u) => !builtinIds.has(u.id))],
      presets: [...illustrativePresets(), ...userPresets],
      sessions: sessions.sort((a, b) => b.updatedAt - a.updatedAt),
      observations: await db.all<PlayerObservation>('observations'),
      solverRefs: await db.all<SolverReference>('solverRefs'),
      attempts: (await db.all<TrainingAttempt>('attempts')).sort((a, b) => a.at - b.at),
      skills: await db.all<SkillState>('skills'),
      flopStudy: Object.fromEntries(flops.map((f) => [f.id, f])),
      configs: [...GAME_PRESETS.map((p) => userConfigs.find((u) => u.id === p.id) ?? p), ...userConfigs.filter((u) => !GAME_PRESETS.some((p) => p.id === u.id))],
    });
  },
  go: (screen) => { set({ screen }); safe(db.setKV('screen', screen)); },
  setSettings: (p) => {
    const settings = { ...get().settings, ...p };
    set({ settings });
    safe(db.setKV('settings', settings));
  },
  openSession: (s) => {
    set({ session: s, past: [], future: [], cursor: null, selClasses: [], selCombo: null, selectedEvent: null, filter: null, highlight: null, viewPos: s.seats.find((x) => x.inHand && !x.isHero)?.position ?? null, screen: 'workspace' });
    safe(db.setKV('activeSession', s.id));
    safe(db.setKV('screen', 'workspace'));
    safe(db.saveSession(s));
    const others = get().sessions.filter((x) => x.id !== s.id);
    set({ sessions: [s, ...others] });
  },
  updateSession: (fn, opts = {}) => {
    const cur = get().session;
    if (!cur) return;
    const next = { ...fn(structuredClone(cur)), updatedAt: Date.now() };
    const undoable = opts.undoable !== false;
    set({
      session: next,
      past: undoable ? [...get().past.slice(-99), cur] : get().past,
      future: undoable ? [] : get().future,
      sessions: [next, ...get().sessions.filter((x) => x.id !== next.id)],
    });
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => safe(db.saveSession(next)), 400);
  },
  setEvents: (events) => get().updateSession((s) => { s.lines = s.lines.map((l) => (l.id === s.activeLine ? { ...l, events } : l)); return s; }),
  undo: () => {
    const { past, session, future } = get();
    if (!past.length || !session) return;
    const prev = past[past.length - 1];
    set({ session: prev, past: past.slice(0, -1), future: [session, ...future], cursor: null });
    safe(db.saveSession(prev));
  },
  redo: () => {
    const { past, session, future } = get();
    if (!future.length || !session) return;
    const nxt = future[0];
    set({ session: nxt, past: [...past, session], future: future.slice(1), cursor: null });
    safe(db.saveSession(nxt));
  },
  deleteSession: async (id) => {
    await db.del('sessions', id);
    const sessions = get().sessions.filter((s) => s.id !== id);
    set({ sessions, ...(get().session?.id === id ? { session: null } : {}) });
  },
  set: (p) => set(p),
  notify: (msg) => {
    set({ toast: msg });
    setTimeout(() => { if (get().toast === msg) set({ toast: null }); }, 3500);
  },
  saveProfile: (p) => { set({ profiles: [...get().profiles.filter((x) => x.id !== p.id), p] }); safe(db.put('profiles', p)); },
  deleteProfile: (id) => {
    const builtin = builtinProfiles().find((p) => p.id === id);
    set({ profiles: builtin ? get().profiles.map((p) => (p.id === id ? builtin : p)) : get().profiles.filter((p) => p.id !== id) });
    safe(db.del('profiles', id));
  },
  savePreset: (p) => { set({ presets: [...get().presets.filter((x) => x.id !== p.id), p] }); safe(db.put('ranges', p)); },
  deletePreset: (id) => { set({ presets: get().presets.filter((x) => x.id !== id) }); safe(db.del('ranges', id)); },
  saveObservation: (o) => { set({ observations: [...get().observations.filter((x) => x.id !== o.id), o] }); safe(db.put('observations', o)); },
  deleteObservation: (id) => { set({ observations: get().observations.filter((x) => x.id !== id) }); safe(db.del('observations', id)); },
  saveSolverRef: (r) => { set({ solverRefs: [...get().solverRefs.filter((x) => x.id !== r.id), r] }); safe(db.put('solverRefs', r)); },
  deleteSolverRef: (id) => { set({ solverRefs: get().solverRefs.filter((x) => x.id !== id) }); safe(db.del('solverRefs', id)); },
  recordAttempt: (a, skill) => {
    set({ attempts: [...get().attempts, a], skills: [...get().skills.filter((s) => s.skill !== skill.skill), skill] });
    safe(db.put('attempts', a));
    safe(db.put('skills', skill));
  },
  saveFlopStudy: (e) => { set({ flopStudy: { ...get().flopStudy, [e.id]: e } }); safe(db.put('flopStudy', e)); },
  saveConfig: (c) => { set({ configs: [...get().configs.filter((x) => x.id !== c.id), c] }); safe(db.put('configs', c)); },
  deleteConfig: (id) => { set({ configs: get().configs.filter((x) => x.id !== id) }); safe(db.del('configs', id)); },
}));

export const newId = uid;
export { activeEvents };
