import { describe, it, expect } from 'vitest';
import { preflopAdvice } from '../src/engine/preflopAdvice';
import { parseRange } from '../src/engine/parser';
import { POSITIONS } from '../src/engine/game';
import { builtinProfiles } from '../src/engine/profiles';
import { NUM_COMBOS } from '../src/engine/combos';

const positions = POSITIONS[9];
describe('preflopAdvice', () => {
  it('only recommends hands from the starting range, keeping their weights', () => {
    const start = parseRange('22+,A2s+,KTs+,QTs+,JTs,AJo+,KQo,T9s:0.5');
    const adv = preflopAdvice({ node: 'unopened', position: 'CO', positions, tableSize: 9, vs: 'any', start, opp: null, effBB: 100 });
    expect(adv.lines.length).toBeGreaterThan(0);
    for (const l of adv.lines) for (let i = 0; i < NUM_COMBOS; i++) if (l.weights[i] > 0) { expect(start[i]).toBeGreaterThan(0); expect(l.weights[i]).toBeCloseTo(start[i]); }
    for (const f of Object.values(adv.suggestion)) for (let i = 0; i < NUM_COMBOS; i++) if (f![i] > 0) expect(start[i]).toBeGreaterThan(0);
    expect(adv.comments.join(' ')).toMatch(/not solver output/);
  });
  it('tailors comments to the opponent profile', () => {
    const start = new Float64Array(NUM_COMBOS).fill(1);
    const profs = builtinProfiles();
    const a = preflopAdvice({ node: 'vsOpen', position: 'BTN', positions, tableSize: 9, vs: 'UTG', start, opp: null, effBB: 100 });
    const nit = profs.find((p) => /nit/i.test(p.name));
    if (nit) {
      const b = preflopAdvice({ node: 'vsOpen', position: 'BTN', positions, tableSize: 9, vs: 'UTG', start, opp: nit, effBB: 100 });
      expect(b.comments.join(' ')).not.toEqual(a.comments.join(' '));
    }
  });
});

describe('preflopAdvice and the opponent profile', () => {
  const start = new Float64Array(NUM_COMBOS).fill(1);
  const profs = builtinProfiles();
  const P = (id: string) => profs.find((p) => p.id === `tmpl-${id}`)!;
  const combos = (opp: ReturnType<typeof P> | null, node: 'vsOpen' | 'vs3bet' | 'vsLimp' | 'unopened', role: RegExp) =>
    preflopAdvice({ node, position: 'BTN', positions, tableSize: 9, vs: node === 'unopened' ? 'any' : 'CO', start, opp, effBB: 100 })
      .lines.filter((l) => role.test(l.role)).reduce((t, l) => t + l.combos, 0);
  it('3-bets wider against a wide opener than against a nit', () => {
    expect(combos(P('maniac'), 'vsOpen', /3-bet for value/)).toBeGreaterThan(combos(P('nit'), 'vsOpen', /3-bet for value/));
  });
  it('drops 3-bet bluffs against a calling station', () => {
    expect(combos(P('station'), 'vsOpen', /bluff/)).toBeLessThan(combos(null, 'vsOpen', /bluff/));
  });
  it('4-bets wider against a light 3-bettor', () => {
    expect(combos(P('lag'), 'vs3bet', /4-bet for value/)).toBeGreaterThanOrEqual(combos(P('nit'), 'vs3bet', /4-bet for value/));
  });
  it('every attribute can change the advice (widths or comments)', () => {
    const base = P('unknown');
    const ref = preflopAdvice({ node: 'vsOpen', position: 'BTN', positions, tableSize: 9, vs: 'CO', start, opp: base, effBB: 100 });
    const sig = (a: typeof ref) => a.lines.map((l) => l.combos.toFixed(1)).join() + a.comments.join();
    for (const k of Object.keys(base.stats) as (keyof typeof base.stats)[]) {
      const changed = sig(preflopAdvice({ node: k === 'squeeze' ? 'unopened' : 'vsOpen', position: 'BTN', positions, tableSize: 9, vs: k === 'squeeze' ? 'any' : 'CO', start, opp: { ...base, stats: { ...base.stats, [k]: { low: 0.9, base: 0.95, high: 1 } } }, effBB: 100 }));
      expect(changed, k).not.toEqual(sig(k === 'squeeze' ? preflopAdvice({ node: 'unopened', position: 'BTN', positions, tableSize: 9, vs: 'any', start, opp: base, effBB: 100 }) : ref));
    }
    for (const k of Object.keys(base.tendencies) as (keyof typeof base.tendencies)[]) {
      const hi = sig(preflopAdvice({ node: 'vsOpen', position: 'BTN', positions, tableSize: 9, vs: 'CO', start, opp: { ...base, tendencies: { ...base.tendencies, [k]: 0.95 } }, effBB: 100 }));
      expect(hi, k).not.toEqual(sig(ref));
    }
  });
});
