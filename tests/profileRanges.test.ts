import { describe, it, expect } from 'vitest';
import { builtinProfiles } from '../src/engine/profiles';
import { profileRange, profileRangeWidth } from '../src/engine/profileRanges';
import { NUM_COMBOS } from '../src/engine/combos';

const P = (k: string) => builtinProfiles().find((p) => p.id === `tmpl-${k}`)!;
const combos = (w: Float64Array) => { let t = 0; for (let i = 0; i < NUM_COMBOS; i++) t += w[i]; return t; };
describe('profile ranges', () => {
  it('looser profiles play more hands; later seats play more than earlier ones', () => {
    expect(profileRangeWidth(P('station'), 'vpip', 9, 'UTG')).toBeGreaterThan(profileRangeWidth(P('nit'), 'vpip', 9, 'UTG'));
    expect(profileRangeWidth(P('tag'), 'vpip', 9, 'BTN')).toBeGreaterThan(profileRangeWidth(P('tag'), 'vpip', 9, 'UTG'));
    expect(profileRangeWidth(P('maniac'), 'open', 9, 'UTG')).toBeGreaterThan(profileRangeWidth(P('nit'), 'open', 9, 'UTG'));
  });
  it('follows edits to the profile at once', () => {
    const p = P('unknown');
    const before = combos(profileRange(p, 'vpip', 9, 'UTG'));
    const q = { ...p, stats: { ...p.stats, vpip: { low: 0.5, base: 0.6, high: 0.7 } } };
    expect(combos(profileRange(q, 'vpip', 9, 'UTG'))).toBeGreaterThan(before);
  });
  it('the PFR range sits inside the VPIP range', () => {
    for (const k of ['nit', 'tag', 'lag', 'station', 'maniac']) {
      const v = profileRange(P(k), 'vpip', 9, 'CO'), o = profileRange(P(k), 'open', 9, 'CO');
      for (let i = 0; i < NUM_COMBOS; i++) if (o[i] > 0) expect(v[i]).toBeGreaterThan(0);
    }
  });
});
