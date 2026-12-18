/**
 * Preflop range construction.
 *
 * Model (transparent, ILLUSTRATIVE — not a GTO solution):
 *  1. Hand classes are ordered by a "playability score" derived from this
 *     app's own equity calculations (see preflopOrder.ts) plus small bonuses
 *     for suitedness and connectedness.
 *  2. A player's first voluntary action selects a band of that ordering whose
 *     width (% of all 1,326 combos) depends on position, the opponent profile
 *     (VPIP/PFR/3-bet/…), stack depth, open size, callers and rake.
 *  3. Later actions (call a 3-bet, 4-bet, …) select a fraction of the
 *     player's CURRENT range.
 * Every factor is returned as P(action | combo) and multiplied into the range,
 * with a list of human-readable assumptions.
 */
import { CLASS_COMBOS, CLASS_NAMES, NUM_COMBOS, classFromName, classKind, classRanks } from './combos';
import { PREFLOP_ORDER } from './preflopOrder';
import { PlayerProfile, stat, EstimateLevel } from './profiles';
import { ResolvedAction, TableSize } from './game';
import { Weights } from './range';

export type PreflopScenario =
  | 'rfi' | 'openLimp' | 'overlimp' | 'isoRaise' | 'coldCall' | 'blindDefense' | 'bbCheck' | 'sbComplete'
  | 'threeBet' | 'squeeze' | 'fourBet' | 'fiveBet' | 'limpReraise' | 'limpCall'
  | 'callVsThreeBet' | 'callVsFourBet' | 'callVsFiveBet' | 'fold';

export const SCENARIO_LABELS: Record<PreflopScenario, string> = {
  rfi: 'Raise first in', openLimp: 'Open limp', overlimp: 'Overlimp', isoRaise: 'Isolation raise', coldCall: 'Cold call',
  blindDefense: 'Blind defense (call)', bbCheck: 'BB checks option', sbComplete: 'SB completes', threeBet: '3-bet',
  squeeze: 'Squeeze', fourBet: '4-bet', fiveBet: '5-bet+', limpReraise: 'Limp-reraise', limpCall: 'Limp-call a raise',
  callVsThreeBet: 'Call vs 3-bet', callVsFourBet: 'Call vs 4-bet', callVsFiveBet: 'Call vs 5-bet+', fold: 'Fold',
};

// ---- playability ordering --------------------------------------------------
function playScore(name: string, eqHU: number, eq4: number): number {
  const cls = classFromName(name);
  const k = classKind(cls);
  const [h, l] = classRanks(cls);
  let s = eqHU * 0.5 + eq4;
  if (k === 'suited') s += 0.02;
  if (k !== 'pair') {
    const gap = h - l - 1;
    if (l >= 3 && gap <= 2) s += [0.02, 0.012, 0.006][gap];
  }
  return s;
}
export const CLASS_ORDER: number[] = PREFLOP_ORDER
  .map((r) => ({ cls: classFromName(r.name), s: playScore(r.name, r.eqHU, r.eq4way) }))
  .sort((a, b) => b.s - a.s)
  .map((x) => x.cls);
/** rank position of each class in CLASS_ORDER (0 = best) */
export const CLASS_RANK: Int16Array = (() => {
  const r = new Int16Array(169);
  CLASS_ORDER.forEach((c, i) => (r[c] = i));
  return r;
})();
/** combo ordering by class rank */
export const COMBO_ORDER: number[] = CLASS_ORDER.flatMap((c) => CLASS_COMBOS[c]);

/**
 * Combos between cumulative fractions [from, to) of the ordering, measured in
 * weighted combos of `base` (a full range when base is null). Boundary classes
 * get fractional weights so widths are exact.
 */
export function band(from: number, to: number, base: Weights | null = null): Weights {
  const out = new Float64Array(NUM_COMBOS);
  let total = 0;
  for (let i = 0; i < NUM_COMBOS; i++) total += base ? base[i] : 1;
  if (total <= 0 || to <= from) return out;
  const lo = Math.max(0, from) * total, hi = Math.min(1, to) * total;
  let cum = 0;
  for (const cls of CLASS_ORDER) {
    const ids = CLASS_COMBOS[cls];
    let w = 0;
    for (const id of ids) w += base ? base[id] : 1;
    if (w <= 0) continue;
    const start = cum, end = cum + w;
    const overlap = Math.max(0, Math.min(end, hi) - Math.max(start, lo));
    const frac = overlap / w;
    if (frac > 0) for (const id of ids) out[id] = frac;
    cum = end;
    if (cum >= hi) break;
  }
  return out;
}
export const topPercent = (pct: number, base: Weights | null = null) => band(0, pct, base);

// ---- baselines -------------------------------------------------------------
/** Illustrative RFI widths (fraction of all combos) for an "Unknown" (PFR 14%) player. */
export const RFI_BASE: Record<TableSize, Record<string, number>> = {
  2: { BTN: 0.75 },
  6: { LJ: 0.17, HJ: 0.21, CO: 0.27, BTN: 0.42, SB: 0.36 },
  8: { UTG: 0.13, 'UTG+1': 0.15, LJ: 0.18, HJ: 0.21, CO: 0.27, BTN: 0.4, SB: 0.34 },
  9: { UTG: 0.11, 'UTG+1': 0.13, 'UTG+2': 0.15, LJ: 0.18, HJ: 0.21, CO: 0.27, BTN: 0.4, SB: 0.34 },
  10: { UTG: 0.1, 'UTG+1': 0.11, 'UTG+2': 0.13, MP: 0.15, LJ: 0.18, HJ: 0.21, CO: 0.27, BTN: 0.4, SB: 0.34 },
};
/** Share of 3-bet-worthy hands that flat instead (assumption, from slow-play & calling tendencies). */
export function flatShare(p: PlayerProfile): number {
  return Math.max(0.05, Math.min(0.7, 0.15 + 0.3 * p.tendencies.slowplay + 0.2 * p.tendencies.calling));
}

const REF = { pfr: 0.14, vpip: 0.28, threeBet: 0.05, limp: 0.1, coldCall: 0.1, squeeze: 0.03 };

export interface PreflopContext {
  tableSize: TableSize;
  position: string;
  scenario: PreflopScenario;
  profile: PlayerProfile;
  level?: EstimateLevel;
  /** effective stack in big blinds */
  effStackBB: number;
  /** size of the raise faced, in big blinds (open size, 3-bet size…) */
  facingSizeBB?: number;
  callers?: number;
  playersBehind?: number;
  /** rake + drop as a fraction of a typical flop pot (see rakeImpact); 0 / undefined = no rake */
  rakeFrac?: number;
  /** player's current range (for later actions) */
  current: Weights;
  /** opener position (for cold calls / 3-bets) */
  vsPosition?: string;
  /** straddled pot */
  straddled?: boolean;
}

export interface PreflopModelResult { factor: Weights; scenario: PreflopScenario; assumptions: string[]; width: number }

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** Compute P(action | combo) for a preflop action. */
export function preflopActionFactor(ctx: PreflopContext): PreflopModelResult {
  const lv = ctx.level ?? 'base';
  const p = ctx.profile;
  const st = (k: Parameters<typeof stat>[1]) => stat(p, k, lv);
  const notes: string[] = [`Illustrative model (not a solver range). Profile "${p.name}", ${lv} estimates.`];
  const stackAdj = ctx.effStackBB <= 40 ? 'short' : ctx.effStackBB >= 200 ? 'deep' : 'normal';
  const sizeSens = p.tendencies.sizingSensitivity;
  const sizeFactor = ctx.facingSizeBB ? Math.pow(3 / Math.max(2, ctx.facingSizeBB), sizeSens) : 1;
  const callersFactor = 1 + 0.1 * (ctx.callers ?? 0);
  // rake makes passive entries (calls, limps) cost more: calling widths shrink in proportion (1 − 2 × rake share, min 0.55)
  const rakeFactor = ctx.rakeFrac && ctx.rakeFrac > 0 ? Math.max(0.55, Math.min(1, 1 - 2 * ctx.rakeFrac)) : 1;
  const rakeNote = (f = rakeFactor) => { if (f < 1) notes.push(`Rake ≈ ${(ctx.rakeFrac! * 100).toFixed(1)}% of a typical flop pot: calling/limping width ×${f.toFixed(2)}.`); };
  const rfiBase = RFI_BASE[ctx.tableSize]?.[ctx.position] ?? 0.2;
  const posScale = rfiBase / 0.2; // positional looseness relative to a ~20% opener
  let factor: Weights;
  let width = 0;
  const sc = ctx.scenario;
  const capped = (x: number) => Math.max(0.005, Math.min(1, x));
  switch (sc) {
    case 'rfi': {
      width = capped(rfiBase * (st('pfr') / REF.pfr));
      if (ctx.straddled) { width = capped(width * 0.85); notes.push('Straddled pot: deeper effective price, range tightened 15%.'); }
      factor = topPercent(width);
      notes.push(`${ctx.position} RFI baseline ${pct(rfiBase)} × (PFR ${pct(st('pfr'))} / ${pct(REF.pfr)}) = ${pct(width)} of hands.`);
      break;
    }
    case 'isoRaise': {
      width = capped(rfiBase * (st('pfr') / REF.pfr) * 0.8);
      factor = topPercent(width);
      notes.push(`Isolation raise over limper(s): ~80% of this player's RFI width = ${pct(width)}.`);
      break;
    }
    case 'openLimp':
    case 'overlimp':
    case 'sbComplete': {
      const raiseW = capped(rfiBase * (st('pfr') / REF.pfr));
      const limpW = capped(st('limp') * posScale * (sc === 'overlimp' ? 1.4 : 1) * (sc === 'sbComplete' ? 2 : 1) * rakeFactor);
      rakeNote();
      factor = band(raiseW, raiseW + limpW);
      width = limpW;
      notes.push(`Limping band: hands ranked just below the raising range (${pct(raiseW)}), width ${pct(limpW)} from limp freq ${pct(st('limp'))}.`);
      const trap = p.tendencies.slowplay;
      if (trap > 0.3) {
        const prem = topPercent(0.025);
        for (let i = 0; i < NUM_COMBOS; i++) if (prem[i] > 0) factor[i] = Math.max(factor[i], prem[i] * (trap - 0.3));
        notes.push(`Slow-play tendency ${pct(trap)}: premiums (top 2.5%) limp ${pct(trap - 0.3)} of the time.`);
      }
      break;
    }
    case 'bbCheck': {
      factor = new Float64Array(NUM_COMBOS).fill(1);
      const raiseW = capped(0.12 * (st('pfr') / REF.pfr));
      const raised = topPercent(raiseW);
      for (let i = 0; i < NUM_COMBOS; i++) factor[i] = 1 - raised[i] * (1 - 0.15 * p.tendencies.slowplay);
      notes.push(`BB checks: everything except hands that would usually raise vs limpers (top ${pct(raiseW)}).`);
      width = 1 - raiseW;
      break;
    }
    case 'coldCall':
    case 'blindDefense':
    case 'limpCall': {
      const tb = capped(st('threeBet') * (ctx.position === 'BB' || ctx.position === 'SB' ? 1.2 : 1));
      let cw = st('coldCall') * posScale;
      if (sc === 'blindDefense') cw = st('coldCall') * (ctx.position === 'BB' ? 3 : 1.4);
      if (sc === 'limpCall') cw = 0.6;
      cw *= sizeFactor * callersFactor * rakeFactor;
      if (stackAdj === 'short') cw *= 0.7;
      if (stackAdj === 'deep') cw *= 1.2;
      cw = capped(cw);
      if (sc === 'limpCall') {
        factor = topPercent(cw, ctx.current);
        notes.push(`Limp-call: top ${pct(cw)} of the limping range continues.`);
      } else {
        // The 3-bet region is mixed, not removed: a profile-dependent share of
        // those hands flats (traps / pot control). P(call)+P(3-bet) <= 1 per combo.
        const flat = flatShare(p);
        const tbBand = capped(tb / (1 - flat));
        factor = band(tbBand, tbBand + cw);
        const top = topPercent(tbBand);
        for (let i = 0; i < NUM_COMBOS; i++) if (top[i] > 0) factor[i] = Math.min(1, factor[i] + top[i] * flat);
        notes.push(`Strongest ${pct(tbBand)} of hands: 3-bet ${pct(1 - flat)} / flat ${pct(flat)} (assumed mix from slow-play & calling tendencies, so strong hands are down-weighted, not removed).`);
        notes.push(`Call band below the 3-bet region: width ${pct(cw)}.`);
      }
      width = cw;
      if (ctx.facingSizeBB) notes.push(`Facing ${ctx.facingSizeBB.toFixed(1)} BB: sizing factor ${sizeFactor.toFixed(2)} (sensitivity ${pct(sizeSens)}).`);
      if (ctx.callers) notes.push(`${ctx.callers} caller(s) already in: calling band ×${callersFactor.toFixed(2)}.`);
      if (stackAdj !== 'normal') notes.push(`${stackAdj === 'short' ? 'Short' : 'Deep'} effective stack (${ctx.effStackBB.toFixed(0)} BB) adjusts calling width.`);
      rakeNote();
      break;
    }
    case 'threeBet':
    case 'squeeze': {
      const base = sc === 'squeeze' ? st('squeeze') : st('threeBet');
      width = capped(base * (ctx.position === 'BB' || ctx.position === 'SB' ? 1.2 : 1) * (stackAdj === 'short' ? 1.2 : 1));
      const flat = flatShare(p);
      const tbBand = capped(width / (1 - flat));
      factor = topPercent(tbBand);
      for (let i = 0; i < NUM_COMBOS; i++) factor[i] *= 1 - flat;
      notes.push(`${sc === 'squeeze' ? 'Squeeze' : '3-bet'} frequency ${pct(base)} → strongest ${pct(tbBand)} of hands, each 3-bet ${pct(1 - flat)} of the time (the rest flat; assumption).`);
      break;
    }
    case 'limpReraise': {
      factor = topPercent(0.25, ctx.current);
      width = 0.25;
      notes.push('Limp-reraise: strongest ~25% of the limping range (traps), assumption.');
      break;
    }
    case 'fourBet': {
      width = capped(st('threeBet') * 0.4);
      factor = topPercent(width);
      notes.push(`4-bet ≈ 40% of 3-bet frequency → top ${pct(width)} of hands.`);
      break;
    }
    case 'fiveBet': {
      width = 0.025;
      factor = topPercent(width);
      notes.push('5-bet / jam: top 2.5% of hands (assumption).');
      break;
    }
    case 'callVsThreeBet':
    case 'callVsFourBet':
    case 'callVsFiveBet': {
      const contFrac = sc === 'callVsThreeBet' ? 0.3 + 0.4 * p.tendencies.calling : sc === 'callVsFourBet' ? 0.25 + 0.3 * p.tendencies.calling : 0.5 + 0.3 * p.tendencies.stackCommitment;
      const raiseFrac = sc === 'callVsThreeBet' ? 0.08 : sc === 'callVsFourBet' ? 0.1 : 0;
      factor = band(raiseFrac, raiseFrac + contFrac * sizeFactor * Math.sqrt(rakeFactor), ctx.current); // bigger pots: the cap bites, so rake matters less
      rakeNote(Math.sqrt(rakeFactor));
      width = contFrac;
      notes.push(`Continues with ${pct(contFrac * sizeFactor)} of the current range, after removing the top ${pct(raiseFrac)} that re-raises (calling tendency ${pct(p.tendencies.calling)}).`);
      break;
    }
    case 'fold':
    default:
      factor = new Float64Array(NUM_COMBOS).fill(1);
      notes.push('Fold: range no longer tracked.');
  }
  return { factor, scenario: sc, assumptions: notes, width };
}

/** Determine the preflop scenario of an action from the preflop history before it. */
export function classifyPreflopAction(historyBefore: ResolvedAction[], position: string, effective: ResolvedAction['effective']): PreflopScenario {
  const pre = historyBefore.filter((h) => h.street === 'preflop' && !h.auto);
  let raises = 0, limpers = 0, callersSinceRaise = 0;
  let iLimped = false, iRaised = false;
  for (const h of pre) {
    if (h.effective === 'raise' || h.effective === 'bet') { raises++; callersSinceRaise = 0; if (h.position === position) iRaised = true; }
    else if (h.effective === 'call') {
      if (raises === 0) { limpers++; if (h.position === position) iLimped = true; }
      else callersSinceRaise++;
    }
  }
  if (effective === 'fold') return 'fold';
  if (effective === 'check') return 'bbCheck';
  if (effective === 'raise' || effective === 'bet') {
    if (iLimped && raises >= 1) return 'limpReraise';
    if (raises === 0) return limpers > 0 ? 'isoRaise' : 'rfi';
    if (raises === 1) return callersSinceRaise > 0 ? 'squeeze' : 'threeBet';
    if (raises === 2) return 'fourBet';
    return 'fiveBet';
  }
  // call
  if (raises === 0) {
    if (position === 'SB') return 'sbComplete';
    return limpers > 0 ? 'overlimp' : 'openLimp';
  }
  if (iLimped && raises === 1) return 'limpCall';
  if (iRaised || raises >= 2) {
    if (raises === 2) return 'callVsThreeBet';
    if (raises === 3) return 'callVsFourBet';
    if (raises >= 4) return 'callVsFiveBet';
  }
  if (raises === 1) return position === 'BB' || position === 'SB' ? 'blindDefense' : 'coldCall';
  if (raises === 2) return 'callVsThreeBet';
  return 'callVsFourBet';
}

/** Illustrative baseline library: RFI ranges for every table size & position. */
export interface RangePreset {
  id: string;
  name: string;
  notation: string;
  source: 'illustrative' | 'user' | 'solver';
  category: string;
  description: string;
  createdAt: number;
}

export function illustrativePresets(): RangePreset[] {
  const out: RangePreset[] = [];
  for (const size of [6, 8, 9] as TableSize[]) {
    for (const [pos, w] of Object.entries(RFI_BASE[size])) {
      out.push({
        id: `ill-rfi-${size}-${pos}`, name: `${size}-max ${pos} RFI (${(w * 100).toFixed(0)}%)`,
        notation: weightsToClassNotation(topPercent(w)), source: 'illustrative', category: 'RFI',
        description: `Illustrative baseline: top ${(w * 100).toFixed(0)}% by RangeLab playability score. NOT a solver output.`,
        createdAt: 0,
      });
    }
  }
  const extra: [string, string, string, string][] = [
    ['ill-3bet-linear', '3-bet linear (≈5%)', 'TT+,AQs+,AKo,KQs:0.5', '3-bet'],
    ['ill-3bet-polar', '3-bet polar example', 'QQ+,AKs,AKo,A5s-A4s,K9s:0.5,76s:0.5', '3-bet'],
    ['ill-bb-defend', 'BB defend vs late open (example)', '22-99,A2s-AJs,K2s+,Q6s+,J7s+,T7s+,96s+,85s+,75s+,64s+,54s,A2o-AJo,K9o+,Q9o+,J9o+,T9o,98o', 'Defense'],
    ['ill-coldcall', 'Cold call vs open (example)', '22-JJ,AJs-ATs,KQs,KJs,QJs,JTs,T9s,98s,87s,AQo', 'Cold call'],
  ];
  for (const [id, name, notation, category] of extra) {
    out.push({ id, name, notation, source: 'illustrative', category, description: 'Hand-written illustrative example for study. NOT a solver output.', createdAt: 0 });
  }
  return out;
}

/** Class-level notation helper (fractional classes get a weight suffix). */
function weightsToClassNotation(w: Weights): string {
  const parts: string[] = [];
  for (const cls of CLASS_ORDER) {
    const x = w[CLASS_COMBOS[cls][0]];
    if (x > 0) parts.push(CLASS_NAMES[cls] + (x < 1 ? `:${Number(x.toFixed(3))}` : ''));
  }
  return parts.join(',');
}
