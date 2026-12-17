/**
 * River range reconstruction & decision analysis.
 *
 * On the river every comparison is exact: hero's 7-card hand vs each
 * combination of the opponent's (weighted) betting range, card removal applied.
 *
 * EV conventions (relative to folding = 0; chips already in the pot are sunk):
 *   P = pot before the opponent's bet, B = opponent bet, R = hero raise-to.
 *   Call:  EV = eq · (P + 2B − rake) − B
 *   Raise: EV = f · (P + B) + (1 − f) · [eqC · (P + 2R − rake) − R]
 *     f   = assumed opponent fold frequency (user input)
 *     eqC = hero equity vs the strongest (1 − f) of the betting range
 *   Re-raises by the opponent are NOT modelled (stated in the UI).
 */
import { Card } from './cards';
import { COMBO_HI, COMBO_LO, NUM_COMBOS } from './combos';
import { evaluateHand } from './evaluator';
import { boardContext } from './handinfo';
import { BucketAssignment, Bucket } from './buckets';
import { Weights } from './range';

export interface RiverInput {
  board: Card[];
  hero: [Card, Card];
  range: Weights;          // opponent's betting range (raw weights)
  baseMask: Uint8Array;    // board + dead (NOT hero) — used to report blocked combos
  assign: (BucketAssignment | null)[] | null;
  pot: number;
  bet: number;
  rake?: number;
  raiseTo?: number;
  foldToRaise?: number;
  allInTo?: number;
  foldToAllIn?: number;
}

export interface RiverReport {
  totalWeight: number;
  beatsHero: number;      // value vs hero (weighted)
  tiesHero: number;
  losesToHero: number;    // bluffs vs hero (weighted)
  valueToBluff: number;
  bluffShare: number;
  blockedValue: number;
  blockedBluff: number;
  requiredEquity: number;
  equity: number;
  evCall: number;
  evRaise: number | null;
  evAllIn: number | null;
  eqVsCallingRaise: number | null;
  eqVsCallingAllIn: number | null;
  buckets: Record<Bucket, number>;
  missedDraws: number;
  perCombo: { combo: number; weight: number; result: 'win' | 'tie' | 'lose' }[];
  warnings: string[];
}

export function riverAnalysis(inp: RiverInput): RiverReport {
  if (inp.board.length !== 5) throw new Error('River analysis needs a 5-card board');
  const ctx = boardContext(inp.board);
  const [h1, h2] = inp.hero;
  if (ctx.dead[h1] || ctx.dead[h2]) throw new Error('Hero cards conflict with the board');
  const hs = evaluateHand(h1, h2, inp.board);
  const buckets = { cpfs: 0, thick: 0, thin: 0, sdv: 0, draw: 0, air: 0 } as Record<Bucket, number>;
  let tot = 0, beat = 0, tie = 0, lose = 0, bVal = 0, bBluff = 0;
  const per: RiverReport['perCombo'] = [];
  const live: { i: number; w: number; s: number }[] = [];
  for (let i = 0; i < NUM_COMBOS; i++) {
    const w = inp.range[i];
    if (!(w > 0) || !inp.baseMask[i]) continue;
    const s = ctx.scores[i];
    if (s < 0) continue;
    const blocked = COMBO_HI[i] === h1 || COMBO_HI[i] === h2 || COMBO_LO[i] === h1 || COMBO_LO[i] === h2;
    if (blocked) {
      if (s > hs) bVal += w; else if (s < hs) bBluff += w;
      continue;
    }
    tot += w;
    const result = s > hs ? 'lose' : s === hs ? 'tie' : 'win';
    if (s > hs) beat += w; else if (s === hs) tie += w; else lose += w;
    per.push({ combo: i, weight: w, result });
    live.push({ i, w, s });
    const a = inp.assign?.[i];
    if (a) buckets[a.bucket] += w;
  }
  const warnings: string[] = [];
  if (tot <= 0) warnings.push("The opponent's range is empty after card removal — nothing to analyze.");
  const eq = tot > 0 ? (lose + tie / 2) / tot : 0;
  const rake = inp.rake ?? 0;
  const P = inp.pot, B = inp.bet;
  const req = B > 0 ? B / (P + 2 * B) : 0;
  const evCall = eq * (P + 2 * B - rake) - B;
  // calling range for raises: strongest (1 - f) share of weight
  live.sort((x, y) => y.s - x.s);
  const eqVsTop = (frac: number): number | null => {
    if (tot <= 0 || frac <= 0) return null;
    const lim = frac * tot;
    let acc = 0, win = 0, wsum = 0;
    for (const c of live) {
      if (acc >= lim - 1e-12) break;
      const take = Math.min(c.w, lim - acc);
      acc += take; wsum += take;
      win += take * (hs > c.s ? 1 : hs === c.s ? 0.5 : 0);
    }
    return wsum > 0 ? win / wsum : null;
  };
  const raiseEv = (to: number | undefined, f: number | undefined) => {
    if (to === undefined || f === undefined || !(to > B)) return { ev: null, eqC: null };
    const eqC = eqVsTop(1 - f);
    if (eqC === null) return { ev: f * (P + B), eqC: null };
    return { ev: f * (P + B) + (1 - f) * (eqC * (P + 2 * to - rake) - to), eqC };
  };
  const r = raiseEv(inp.raiseTo, inp.foldToRaise);
  const ai = raiseEv(inp.allInTo, inp.foldToAllIn);
  const missed = missedDrawWeight(inp.board, inp.range, inp.baseMask, inp.hero);
  return {
    totalWeight: tot, beatsHero: beat, tiesHero: tie, losesToHero: lose,
    valueToBluff: lose > 0 ? beat / lose : Infinity, bluffShare: tot > 0 ? lose / tot : 0,
    blockedValue: bVal, blockedBluff: bBluff, requiredEquity: req, equity: eq, evCall,
    evRaise: r.ev, evAllIn: ai.ev, eqVsCallingRaise: r.eqC, eqVsCallingAllIn: ai.eqC,
    buckets, missedDraws: missed, perCombo: per, warnings,
  };
}

/** Weighted combos that had ≥ 8 outs on the turn and finished with less than a pair of their own. */
export function missedDrawWeight(board: Card[], range: Weights, baseMask: Uint8Array, hero: Card[]): number {
  if (board.length !== 5) return 0;
  const turn = boardContext(board.slice(0, 4));
  const river = boardContext(board);
  let m = 0;
  for (const i of river.sortedPossible) {
    const w = range[i];
    if (!(w > 0) || !baseMask[i]) continue;
    if (hero.includes(COMBO_HI[i]) || hero.includes(COMBO_LO[i])) continue;
    if (turn.scores[i] < 0) continue;
    // cheap test: flush draw or straight draw on the turn that did not get there
    const tSc = turn.scores[i], rSc = river.scores[i];
    const tCat = tSc >> 20, rCat = rSc >> 20;
    if (rCat >= 4) continue;
    if (tCat >= 2) continue;
    const suits = [0, 0, 0, 0];
    for (const c of [...board.slice(0, 4), COMBO_HI[i], COMBO_LO[i]]) suits[c & 3]++;
    const fd = suits.some((x, s) => x === 4 && ((COMBO_HI[i] & 3) === s || (COMBO_LO[i] & 3) === s));
    if (fd || openEnded(board.slice(0, 4), i)) m += w;
  }
  return m;
}

function openEnded(board4: Card[], i: number): boolean {
  let m = 0;
  for (const c of [...board4, COMBO_HI[i], COMBO_LO[i]]) { const r = c >> 2; m |= 1 << (r + 1); if (r === 12) m |= 1; }
  let outs = 0;
  for (let r = 0; r < 13; r++) {
    let mm = m | (1 << (r + 1));
    if (r === 12) mm |= 1;
    for (let s = 0; s <= 9; s++) if (((mm >> s) & 31) === 31 && ((m >> s) & 31) !== 31) { outs++; break; }
  }
  return outs >= 2;
}
