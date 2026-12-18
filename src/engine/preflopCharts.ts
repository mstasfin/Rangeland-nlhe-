/**
 * User preflop charts: for one seat in one preflop situation ("node"), the
 * frequency of every action for every combo (fold = whatever is left).
 * When a hand is replayed, a preflop action that matches a chart multiplies the
 * player's range by P(that action | combo) from the chart, in place of the
 * profile model. Charts are the user's own assumptions.
 */
import type { ResolvedAction } from './game';
import { CLASS_COMBOS, CLASS_NAMES, NUM_COMBOS, classKind, classRanks } from './combos';

export type ChartNode = 'unopened' | 'vsLimp' | 'vsOpen' | 'vsOpenCall' | 'vs3bet' | 'vs4bet' | 'limpVsRaise';
export type ChartAction = 'raise' | 'call' | 'limp' | 'check';

export interface PreflopChart {
  id: string;
  position: string;
  node: ChartNode;
  /** aggressor's position ("any" = whoever raised) */
  vs: string;
  /** sparse per-combo frequency of each action, 0–1; fold = 1 − sum */
  freqs: Partial<Record<ChartAction, [number, number][]>>;
  updatedAt: number;
}

export const NODES: ChartNode[] = ['unopened', 'vsLimp', 'vsOpen', 'vsOpenCall', 'vs3bet', 'vs4bet', 'limpVsRaise'];
export const NODE_LABEL: Record<ChartNode, string> = {
  unopened: 'Unopened pot (first in)',
  vsLimp: 'Facing limper(s)',
  vsOpen: 'Facing an open raise',
  vsOpenCall: 'Facing an open raise + caller(s)',
  vs3bet: 'Facing a 3-bet',
  vs4bet: 'Facing a 4-bet',
  limpVsRaise: 'Limped, then facing a raise',
};

/** The actions available at a node for a seat (fold always included first). */
export function nodeActions(node: ChartNode, position: string): { action: ChartAction | 'fold'; label: string }[] {
  const blind = position === 'SB' || position === 'BB';
  switch (node) {
    case 'unopened': return [{ action: 'fold', label: 'Fold' }, { action: 'limp', label: position === 'SB' ? 'Complete (limp)' : 'Open limp' }, { action: 'raise', label: 'Open raise (RFI)' }];
    case 'vsLimp': return position === 'BB'
      ? [{ action: 'check', label: 'Check option' }, { action: 'raise', label: 'Iso-raise' }]
      : [{ action: 'fold', label: 'Fold' }, { action: 'limp', label: position === 'SB' ? 'Complete (overlimp)' : 'Overlimp' }, { action: 'raise', label: 'Iso-raise' }];
    case 'vsOpen': return [{ action: 'fold', label: 'Fold' }, { action: 'call', label: blind ? 'Defend (call)' : 'Cold call' }, { action: 'raise', label: '3-bet' }];
    case 'vsOpenCall': return [{ action: 'fold', label: 'Fold' }, { action: 'call', label: blind ? 'Overcall (defend)' : 'Overcall (cold call)' }, { action: 'raise', label: 'Squeeze' }];
    case 'vs3bet': return [{ action: 'fold', label: 'Fold' }, { action: 'call', label: 'Call 3-bet' }, { action: 'raise', label: '4-bet' }];
    case 'vs4bet': return [{ action: 'fold', label: 'Fold' }, { action: 'call', label: 'Call 4-bet' }, { action: 'raise', label: '5-bet / jam' }];
    case 'limpVsRaise': return [{ action: 'fold', label: 'Fold' }, { action: 'call', label: 'Limp-call' }, { action: 'raise', label: 'Limp-reraise' }];
  }
}

/** Which nodes a seat can face at this table (positions in preflop order). */
export function nodesFor(position: string, positions: string[]): ChartNode[] {
  const i = positions.indexOf(position);
  const first = i === 0;
  return NODES.filter((n) => {
    if (n === 'unopened') return position !== 'BB';
    if (n === 'vsLimp' || n === 'vsOpen') return !first;
    if (n === 'vsOpenCall') return i >= 2;
    if (n === 'limpVsRaise') return position !== 'BB';
    return true;
  });
}
/** Aggressor positions that can stand behind a node for this seat ("any" first). */
export function vsOptions(node: ChartNode, position: string, positions: string[]): string[] {
  if (node === 'unopened' || node === 'vsLimp') return ['any'];
  const i = positions.indexOf(position);
  if (node === 'vsOpen') return ['any', ...positions.slice(0, i)];
  if (node === 'vsOpenCall') return ['any', ...positions.slice(0, Math.max(0, i - 1))]; // someone must call in between
  return ['any', ...positions.filter((p) => p !== position)];
}

/** The node a seat is in, from the preflop actions before its action. */
export function preflopSpot(historyBefore: ResolvedAction[], position: string): { node: ChartNode; vs: string } {
  const pre = historyBefore.filter((h) => h.street === 'preflop' && !h.auto);
  let raises = 0, limpers = 0, callersSinceRaise = 0, iLimped = false, last = 'any';
  for (const h of pre) {
    if (h.effective === 'raise' || h.effective === 'bet') { raises++; callersSinceRaise = 0; last = h.position; }
    else if (h.effective === 'call') {
      if (raises === 0) { limpers++; if (h.position === position) iLimped = true; }
      else callersSinceRaise++;
    }
  }
  if (raises === 0) return { node: limpers > 0 ? 'vsLimp' : 'unopened', vs: 'any' };
  if (raises === 1) return { node: iLimped ? 'limpVsRaise' : callersSinceRaise > 0 ? 'vsOpenCall' : 'vsOpen', vs: last };
  return { node: raises === 2 ? 'vs3bet' : 'vs4bet', vs: last };
}
export function chartActionOf(node: ChartNode, effective: string): ChartAction | null {
  if (effective === 'raise' || effective === 'bet') return 'raise';
  if (effective === 'call') return node === 'unopened' || node === 'vsLimp' ? 'limp' : 'call';
  if (effective === 'check') return 'check';
  return null;
}
/** Chart for exactly this vs, else the "any" chart. */
export function findChart(charts: PreflopChart[], position: string, node: ChartNode, vs: string): PreflopChart | null {
  return charts.find((c) => c.position === position && c.node === node && c.vs === vs)
    ?? charts.find((c) => c.position === position && c.node === node && c.vs === 'any') ?? null;
}
export function actionArray(chart: PreflopChart | null, a: ChartAction): Float64Array {
  const out = new Float64Array(NUM_COMBOS);
  for (const [i, f] of chart?.freqs[a] ?? []) out[i] = f;
  return out;
}
/** P(action | combo) from the chart, or null when the chart has no combos for that action. */
export function chartFactor(chart: PreflopChart, a: ChartAction): Float64Array | null {
  const list = chart.freqs[a];
  if (!list || !list.some(([, f]) => f > 0)) return null;
  return actionArray(chart, a);
}
export const toSparse = (w: Float64Array): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i < NUM_COMBOS; i++) if (w[i] > 1e-9) out.push([i, Math.round(w[i] * 1e4) / 1e4]);
  return out;
};

// ---- hand classes for the breakdown table ----------------------------------
export const HAND_GROUPS = ['Pocket pairs', 'Suited aces', 'Suited broadways', 'Suited connectors', 'Suited gappers', 'Other suited', 'Offsuit aces', 'Offsuit broadways', 'Other offsuit'] as const;
export function handGroup(cls: number): number {
  const k = classKind(cls);
  const [h, l] = classRanks(cls);
  if (k === 'pair') return 0;
  const bw = h >= 8 && l >= 8; // T+
  if (k === 'suited') {
    if (h === 12) return 1;
    if (bw) return 2;
    const gap = h - l - 1;
    if (gap === 0) return 3;
    if (gap <= 2) return 4;
    return 5;
  }
  if (h === 12) return 6;
  if (bw) return 7;
  return 8;
}
export const GROUP_OF_CLASS: number[] = CLASS_NAMES.map((_, c) => handGroup(c));
export const GROUP_COMBOS: number[] = HAND_GROUPS.map((_, g) => GROUP_OF_CLASS.reduce((t, x, c) => t + (x === g ? CLASS_COMBOS[c].length : 0), 0));

// ---- quick-select hand groups -----------------------------------------------
export const QUICK_GROUPS: { name: string; test: (cls: number) => boolean }[] = (() => {
  const K = (c: number) => classKind(c), R = (c: number) => classRanks(c);
  const gap = (c: number) => R(c)[0] - R(c)[1] - 1;
  return [
    { name: 'Pocket pairs', test: (c) => K(c) === 'pair' },
    { name: 'Big pairs JJ+', test: (c) => K(c) === 'pair' && R(c)[0] >= 9 },
    { name: 'Mid pairs 77–TT', test: (c) => K(c) === 'pair' && R(c)[0] >= 5 && R(c)[0] <= 8 },
    { name: 'Small pairs 22–66', test: (c) => K(c) === 'pair' && R(c)[0] <= 4 },
    { name: 'Broadways', test: (c) => K(c) !== 'pair' && R(c)[1] >= 8 },
    { name: 'Suited broadways', test: (c) => K(c) === 'suited' && R(c)[1] >= 8 },
    { name: 'Suited', test: (c) => K(c) === 'suited' },
    { name: 'Offsuit', test: (c) => K(c) === 'offsuit' },
    { name: 'Suited connectors', test: (c) => K(c) === 'suited' && gap(c) === 0 },
    { name: 'Connectors', test: (c) => K(c) !== 'pair' && gap(c) === 0 },
    { name: 'Suited one-gappers', test: (c) => K(c) === 'suited' && gap(c) === 1 },
    { name: 'Suited aces', test: (c) => K(c) === 'suited' && R(c)[0] === 12 },
    { name: 'Any ace', test: (c) => R(c)[0] === 12 },
    { name: 'Any king', test: (c) => R(c)[0] === 11 || (K(c) !== 'pair' && R(c)[1] === 11) },
    { name: 'Wheel aces A5–A2', test: (c) => K(c) !== 'pair' && R(c)[0] === 12 && R(c)[1] <= 3 },
  ];
})();
