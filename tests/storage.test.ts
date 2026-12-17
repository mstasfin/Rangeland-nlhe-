import { describe, it, expect, beforeAll } from 'vitest';
import { indexedDB as fakeIDB } from 'fake-indexeddb';
import { setIDBFactory, saveSession, loadSession, exportBackup, importBackup, resetAll, migrateSession, all } from '../src/storage/db';
import { demoSession } from '../src/engine/factory';
import { replay } from '../src/engine/session';
import { builtinProfiles } from '../src/engine/profiles';

const profiles = Object.fromEntries(builtinProfiles().map((p) => [p.id, p]));

beforeAll(() => setIDBFactory(fakeIDB));

describe('25. persistence', () => {
  it('restores a saved analysis session exactly', async () => {
    const s = demoSession();
    await saveSession(s);
    const back = await loadSession(s.id);
    expect(back).not.toBeNull();
    expect(back!.lines).toEqual(s.lines);
    expect(back!.heroCards).toEqual(s.heroCards);
    const a = replay(s, { profiles }), b = replay(back!, { profiles });
    expect(b.error).toBeNull();
    const last = a.snapshots.length - 1;
    expect([...b.snapshots[last].ranges.BB]).toEqual([...a.snapshots[last].ranges.BB]);
  });
  it('exports, resets and re-imports a JSON backup', async () => {
    const s = demoSession();
    await saveSession(s);
    const backup = JSON.parse(JSON.stringify(await exportBackup()));
    await resetAll();
    expect((await all('sessions')).length).toBe(0);
    const res = await importBackup(backup);
    expect(res.counts.sessions).toBeGreaterThanOrEqual(1);
    expect(await loadSession(s.id)).not.toBeNull();
  });
  it('migrates a v0 session (top-level events) to the current schema', () => {
    const s = demoSession();
    const v0: Record<string, unknown> = { ...JSON.parse(JSON.stringify(s)), events: s.lines[0].events };
    delete v0.lines; delete v0.activeLine; delete v0.schemaVersion; delete v0.startingRanges;
    const m = migrateSession(v0);
    expect(m.schemaVersion).toBe(1);
    expect(m.lines[0].events.length).toBe(s.lines[0].events.length);
    expect(replay(m, { profiles }).error).toBeNull();
    expect(() => migrateSession({ schemaVersion: 99 })).toThrow(/newer/);
  });
});
