import { describe, it, expect } from 'vitest';
import { baseConfig } from '../src/engine/game';
import { newSession, evId } from '../src/engine/factory';
import { replay, type HandSession } from '../src/engine/session';
import { builtinProfiles } from '../src/engine/profiles';
import { parseRange } from '../src/engine/parser';
import { preflopSpot, nodesFor, nodeActions, vsOptions, toSparse, type PreflopChart } from '../src/engine/preflopCharts';
import { POSITIONS } from '../src/engine/game';

const profiles = Object.fromEntries(builtinProfiles().map((p) => [p.id, p]));
const chart = (position: string, node: PreflopChart['node'], vs: string, freqs: Record<string, string>): PreflopChart => ({
  id: `${position}-${node}-${vs}`, position, node, vs, updatedAt: 0,
  freqs: Object.fromEntries(Object.entries(freqs).map(([a, n]) => [a, toSparse(parseRange(n))])),
});
const hand = (charts: PreflopChart[]): HandSession => {
  const s = newSession(baseConfig({ tableSize: 9 }), 'UTG', ['BTN']);
  s.lines[0].events = [
    { id: evId(), kind: 'action', position: 'UTG', type: 'raise', amount: 6 },
    { id: evId(), kind: 'action', position: 'BTN', type: 'call' },
  ];
  s.preflopCharts = charts;
  return s;
};
const live = (w: Float64Array) => { let n = 0; for (const x of w) if (x > 0) n++; return n; };

describe('preflop charts', () => {
  it('a chart replaces the profile model for that seat and situation', () => {
    const s = hand([chart('BTN', 'vsOpen', 'any', { call: 'KQs,99', raise: 'AA' }), chart('UTG', 'unopened', 'any', { raise: 'AA,KK,AKs:0.5' })]);
    const r = replay(s, { profiles });
    expect(r.error).toBeNull();
    const last = r.snapshots[r.snapshots.length - 1];
    const btn = last.ranges.BTN;
    expect(live(btn)).toBe(4 + 6); // KQs + 99, nothing else (not AA: that 3-bets)
    expect(btn[parseRange('KQs').findIndex((x) => x > 0)]).toBe(1);
    expect(live(last.ranges.UTG)).toBe(6 + 6 + 4);
    expect(r.snapshots[2].changes[0].fromChart).toBe(true);
    expect(r.snapshots[2].changes[0].assumptions[0]).toContain('Your preflop chart: BTN');
  });
  it('a chart for this exact opener beats the "any" chart; useCharts=false falls back to the model', () => {
    const s = hand([chart('BTN', 'vsOpen', 'any', { call: 'KQs' }), chart('BTN', 'vsOpen', 'UTG', { call: '22' })]);
    expect(live(replay(s, { profiles }).snapshots[2].ranges.BTN)).toBe(6);
    s.useCharts = false;
    const off = replay(s, { profiles }).snapshots[2];
    expect(off.changes[0].fromChart).toBe(false);
    expect(live(off.ranges.BTN)).toBeGreaterThan(50);
  });
  it('a chart with nothing marked for the action falls back to the model, with a note', () => {
    const s = hand([chart('BTN', 'vsOpen', 'any', { raise: 'AA' })]);
    const sn = replay(s, { profiles }).snapshots[2];
    expect(sn.changes[0].fromChart).toBe(false);
    expect(sn.changes[0].assumptions.join(' ')).toContain('no hands marked');
  });
  it('situations, actions and openers per seat', () => {
    const pos = POSITIONS[9];
    expect(nodesFor('UTG', pos)).toEqual(['unopened', 'vs3bet', 'vs4bet', 'limpVsRaise']);
    expect(nodesFor('BB', pos)).toEqual(['vsLimp', 'vsOpen', 'vsOpenCall', 'vs3bet', 'vs4bet']);
    expect(nodeActions('vsOpenCall', 'CO').map((a) => a.label)).toEqual(['Fold', 'Overcall (cold call)', 'Squeeze']);
    expect(nodeActions('vsLimp', 'BB').map((a) => a.action)).toEqual(['check', 'raise']);
    expect(vsOptions('vsOpen', 'CO', pos)).toEqual(['any', 'UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ']);
    expect(vsOptions('vsOpenCall', 'CO', pos)).toEqual(['any', 'UTG', 'UTG+1', 'UTG+2', 'LJ']);
    const h = (position: string, effective: string) => ({ position, effective, street: 'preflop', auto: false }) as never;
    expect(preflopSpot([h('UTG', 'raise'), h('HJ', 'call')], 'BTN')).toEqual({ node: 'vsOpenCall', vs: 'UTG' });
    expect(preflopSpot([h('UTG', 'raise'), h('BTN', 'raise')], 'UTG')).toEqual({ node: 'vs3bet', vs: 'BTN' });
    expect(preflopSpot([h('UTG', 'call'), h('BTN', 'raise')], 'UTG')).toEqual({ node: 'limpVsRaise', vs: 'BTN' });
    expect(preflopSpot([h('UTG', 'call')], 'BB')).toEqual({ node: 'vsLimp', vs: 'any' });
  });
});
