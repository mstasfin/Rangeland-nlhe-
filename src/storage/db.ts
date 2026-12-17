/**
 * Local-first persistence (IndexedDB). No cloud, no authentication.
 *
 * Stores are versioned through DB_VERSION (IndexedDB schema) and
 * SCHEMA_VERSION (record format). `migrateSession` / `migrateBackup` upgrade
 * older records; every import is validated before it is written.
 */
import { HandSession, SCHEMA_VERSION, HandEvent } from '../engine/session';

export const DB_NAME = 'rangelab-nlhe';
export const DB_VERSION = 1;
export const STORES = ['kv', 'sessions', 'ranges', 'profiles', 'observations', 'solverRefs', 'attempts', 'skills', 'flopStudy', 'configs'] as const;
export type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;
let factory: IDBFactory | null = null;

/** Override the IndexedDB factory (tests use fake-indexeddb). */
export function setIDBFactory(f: IDBFactory) {
  factory = f;
  dbPromise = null;
}

function idb(): IDBFactory {
  const f = factory ?? (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!f) throw new Error('IndexedDB is not available in this environment');
  return f;
}

export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = idb().open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: s === 'kv' ? 'key' : s === 'skills' ? 'skill' : 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) => new Promise<T>((resolve, reject) => {
      const t = db.transaction(store, mode);
      const r = fn(t.objectStore(store));
      t.oncomplete = () => resolve(r.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }),
  );
}

export const put = <T>(store: StoreName, value: T) => tx(store, 'readwrite', (s) => s.put(value as unknown as object)).then(() => undefined);
export const get = <T>(store: StoreName, key: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const del = (store: StoreName, key: string) => tx(store, 'readwrite', (s) => s.delete(key)).then(() => undefined);
export const all = <T>(store: StoreName) => tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
export const clear = (store: StoreName) => tx(store, 'readwrite', (s) => s.clear()).then(() => undefined);

export async function getKV<T>(key: string, fallback: T): Promise<T> {
  const r = await get<{ key: string; value: T }>('kv', key);
  return r ? r.value : fallback;
}
export const setKV = <T>(key: string, value: T) => put('kv', { key, value });

// ---------------------------------------------------------------------------
// Migrations
// ---------------------------------------------------------------------------
/** Upgrade a stored/imported session to the current schema. Throws on invalid data. */
export function migrateSession(raw: unknown): HandSession {
  if (!raw || typeof raw !== 'object') throw new Error('Session is not an object');
  const s = { ...(raw as Record<string, unknown>) };
  const v = typeof s.schemaVersion === 'number' ? s.schemaVersion : 0;
  if (v > SCHEMA_VERSION) throw new Error(`Session schema ${v} is newer than this app (${SCHEMA_VERSION})`);
  if (v === 0) {
    // v0: single event list at top level, no lines/branches, no startingRanges
    const events = (Array.isArray(s.events) ? s.events : []) as HandEvent[];
    s.lines = [{ id: 'main', name: 'Main line', events }];
    s.activeLine = 'main';
    delete s.events;
    s.startingRanges = s.startingRanges ?? {};
    s.bucketOverrides = s.bucketOverrides ?? {};
    s.level = s.level ?? 'base';
    s.tags = s.tags ?? [];
    s.notes = s.notes ?? '';
    s.schemaVersion = 1;
  }
  for (const k of ['id', 'name', 'config', 'seats', 'lines', 'activeLine']) if (!(k in s)) throw new Error(`Session missing field "${k}"`);
  if (!Array.isArray(s.lines) || !(s.lines as unknown[]).length) throw new Error('Session has no lines');
  return s as unknown as HandSession;
}

export interface Backup {
  app: 'rangelab-nlhe';
  schemaVersion: number;
  exportedAt: number;
  stores: Partial<Record<StoreName, unknown[]>>;
}

export async function exportBackup(): Promise<Backup> {
  const stores: Partial<Record<StoreName, unknown[]>> = {};
  for (const s of STORES) stores[s] = await all(s);
  return { app: 'rangelab-nlhe', schemaVersion: SCHEMA_VERSION, exportedAt: Date.now(), stores };
}

export function migrateBackup(raw: unknown): Backup {
  const b = raw as Backup;
  if (!b || b.app !== 'rangelab-nlhe') throw new Error('Not a RangeLab backup file');
  if (typeof b.schemaVersion !== 'number') throw new Error('Backup has no schemaVersion');
  const stores = { ...b.stores };
  if (stores.sessions) stores.sessions = stores.sessions.map(migrateSession);
  return { ...b, schemaVersion: SCHEMA_VERSION, stores };
}

export async function importBackup(raw: unknown, mode: 'merge' | 'replace' = 'merge'): Promise<{ counts: Record<string, number> }> {
  const b = migrateBackup(raw);
  const counts: Record<string, number> = {};
  for (const s of STORES) {
    const rows = b.stores[s];
    if (!rows) continue;
    if (mode === 'replace') await clear(s);
    for (const r of rows) await put(s, r);
    counts[s] = rows.length;
  }
  return { counts };
}

export async function resetAll(): Promise<void> {
  for (const s of STORES) await clear(s);
}

export async function saveSession(s: HandSession) {
  await put('sessions', { ...s, updatedAt: Date.now() });
}
export async function loadSession(id: string): Promise<HandSession | null> {
  const r = await get<unknown>('sessions', id);
  return r ? migrateSession(r) : null;
}
