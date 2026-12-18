import { describe, it, expect } from 'vitest';
import { baseConfig, rakeFor, rakeImpact } from '../src/engine/game';
import { requiredEquity, requiredEquityRaked } from '../src/engine/equity';
import { preflopActionFactor } from '../src/engine/preflop';
import { preflopAdvice } from '../src/engine/preflopAdvice';
import { builtinProfiles } from '../src/engine/profiles';
import { POSITIONS } from '../src/engine/game';
import { NUM_COMBOS } from '../src/engine/combos';

const cfg = (o: Partial<ReturnType<typeof baseConfig>>) => ({ ...baseConfig({ tableSize: 9 }), smallBlind: 1, bigBlind: 2, ...o });
const sum = (w: Float64Array) => w.reduce((a, b) => a + b, 0);

describe('rake', () => {
  it('percent up to the cap, plus the drop; no flop no rake', () => {
    expect(rakeFor(cfg({}), 100)).toBe(0);
    expect(rakeFor(cfg({ rakePercent: 10 }), 30)).toBeCloseTo(3);
    expect(rakeFor(cfg({ rakePercent: 10, rakeCap: 5 }), 100)).toBeCloseTo(5);
    expect(rakeFor(cfg({ rakePercent: 10, rakeCap: 5, drop: 1 }), 100)).toBeCloseTo(6);
    expect(rakeFor(cfg({ drop: 3 }), 30)).toBeCloseTo(3);
    expect(rakeFor(cfg({ rakePercent: 10, drop: 1 }), 30, false)).toBe(0);
    expect(rakeFor(cfg({ rakeCap: 7 }), 100)).toBe(0); // a cap alone takes nothing
  });
  it('raises the equity needed to call', () => {
    expect(requiredEquityRaked(3, 2, 0)).toBeCloseTo(requiredEquity(3, 2));
    expect(requiredEquityRaked(3, 2, 0.5)).toBeGreaterThan(requiredEquity(3, 2));
  });
  it('impact grows with the rake and shrinks calling ranges in the model', () => {
    const lo = rakeImpact(cfg({ rakePercent: 5, rakeCap: 7 })), hi = rakeImpact(cfg({ rakePercent: 10, rakeCap: 7, drop: 1 }));
    expect(lo.frac).toBeGreaterThan(0);
    expect(hi.frac).toBeGreaterThan(lo.frac);
    expect(hi.callFactor).toBeLessThan(lo.callFactor);
    expect(rakeImpact(cfg({})).callFactor).toBe(1);
    const profile = builtinProfiles()[0];
    const call = (rakeFrac: number) => sum(preflopActionFactor({ tableSize: 9, position: 'BTN', scenario: 'coldCall', profile, effStackBB: 100, current: new Float64Array(NUM_COMBOS).fill(1), vsPosition: 'CO', rakeFrac }).factor);
    expect(call(hi.frac)).toBeLessThan(call(0));
    const open = (rakeFrac: number) => sum(preflopActionFactor({ tableSize: 9, position: 'BTN', scenario: 'rfi', profile, effStackBB: 100, current: new Float64Array(NUM_COMBOS).fill(1), rakeFrac }).factor);
    expect(open(hi.frac)).toBeCloseTo(open(0)); // raising first in is not changed
  });
  it('recommendations call less and 3-bet more with rake', () => {
    const start = new Float64Array(NUM_COMBOS).fill(1);
    const adv = (rakeFrac: number) => preflopAdvice({ node: 'vsOpen', position: 'BTN', positions: POSITIONS[9], tableSize: 9, vs: 'CO', start, opp: null, effBB: 100, rakeFrac });
    const c = (a: ReturnType<typeof adv>, r: RegExp) => a.lines.filter((l) => r.test(l.role)).reduce((t, l) => t + l.combos, 0);
    expect(c(adv(0.1), /flat call/)).toBeLessThan(c(adv(0), /flat call/));
    expect(c(adv(0.1), /3-bet for value/)).toBeGreaterThanOrEqual(c(adv(0), /3-bet for value/));
    expect(adv(0.1).comments.join(' ')).toMatch(/Rake/);
  });
});
