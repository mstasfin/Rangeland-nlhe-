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
