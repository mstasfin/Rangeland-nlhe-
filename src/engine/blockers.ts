/**
 * Suit-level blocker / unblocker engine.
 *
 * All counts are exact: they come from enumerating the 1,326 combos against
 * the actual board, hero cards and dead cards. Blocker relevance is always
 * reported against the opponent's ASSIGNED range — a blocker only matters
 * through the combos it removes from that range.
 */
import { Card, cardToPretty, suitOf, rankOf } from './cards';
import { COMBO_HI, COMBO_LO, NUM_COMBOS, comboToPretty } from './combos';
import { evaluateHand, categoryOf, HandCategory } from './evaluator';
import { boardContext } from './handinfo';
import { BucketAssignment, Bucket, BUCKETS } from './buckets';
import { Weights } from './range';

export type MadeCategoryKey = 'flush' | 'twoCardFlush' | 'straight' | 'set' | 'twoPair' | 'fullHousePlus' | 'nuts';
export const CATEGORY_KEY_LABELS: Record<MadeCategoryKey, string> = {
  flush: 'Flushes (any)', twoCardFlush: 'Two-card flushes', straight: 'Straights', set: 'Sets', twoPair: 'Two pair (both cards)',
  fullHousePlus: 'Full house or better', nuts: 'Current nuts',
};

/** Does combo i (not touching the board) belong to the category on this board? */
export function inCategory(board: Card[], i: number, key: MadeCategoryKey, nutScore?: number): boolean {
  const a = COMBO_HI[i], b = COMBO_LO[i];
  const s = evaluateHand(a, b, board);
  const cat = categoryOf(s);
  switch (key) {
    case 'flush': return cat === HandCategory.Flush || cat === HandCategory.StraightFlush;
    case 'twoCardFlush': {
      if (!(cat === HandCategory.Flush || cat === HandCategory.StraightFlush)) return false;
      if (suitOf(a) !== suitOf(b)) return false;
      return board.filter((c) => suitOf(c) === suitOf(a)).length >= 3;
    }
    case 'straight': return cat === HandCategory.Straight;
    case 'set': return rankOf(a) === rankOf(b) && board.filter((c) => rankOf(c) === rankOf(a)).length === 1;
    case 'twoPair': {
      const ra = rankOf(a), rb = rankOf(b);
      return ra !== rb && board.some((c) => rankOf(c) === ra) && board.some((c) => rankOf(c) === rb) && cat === HandCategory.TwoPair;
    }
    case 'fullHousePlus': return cat >= HandCategory.FullHouse && cat !== HandCategory.Straight && cat !== HandCategory.Flush;
    case 'nuts': return s === nutScore;
  }
}

export interface CategoryCount {
  key: MadeCategoryKey;
  /** combos possible given board + dead only (hero ignored) */
  theoretical: number;
  /** combos removed by hero's cards */
  blockedByHero: number;
  remaining: number;
  /** weighted combos in the opponent range, before / after hero removal */
  weightedBefore: number;
  weightedAfter: number;
  blockedList: number[];
}

export function categoryCounts(board: Card[], hero: Card[], dead: Card[], range: Weights | null, keys: MadeCategoryKey[] = ['twoCardFlush', 'flush', 'straight', 'set', 'twoPair', 'fullHousePlus', 'nuts']): CategoryCount[] {
  const ctx = boardContext(board);
  const deadM = new Uint8Array(52);
  for (const c of dead) deadM[c] = 1;
  const heroM = new Uint8Array(52);
  for (const c of hero) heroM[c] = 1;
  return keys.map((key) => {
    let theo = 0, blocked = 0, wb = 0, wa = 0;
    const list: number[] = [];
    for (const i of ctx.sortedPossible) {
      const a = COMBO_HI[i], b = COMBO_LO[i];
      if (deadM[a] || deadM[b]) continue;
      if (!inCategory(board, i, key, ctx.nutScore)) continue;
      theo++;
      const w = range ? range[i] : 1;
      wb += w;
      if (heroM[a] || heroM[b]) { blocked++; list.push(i); } else wa += w;
    }
    return { key, theoretical: theo, blockedByHero: blocked, remaining: theo - blocked, weightedBefore: wb, weightedAfter: wa, blockedList: list };
  });
}

export interface CompositionShift {
  before: Record<Bucket, number>;
  after: Record<Bucket, number>;
  totalBefore: number;
  totalAfter: number;
}

/** Opponent bucket composition (weighted share) before vs after removing hero's cards. */
export function compositionShift(range: Weights, assign: (BucketAssignment | null)[], baseMask: Uint8Array, hero: Card[]): CompositionShift {
  const heroM = new Uint8Array(52);
  for (const c of hero) heroM[c] = 1;
  const before = { cpfs: 0, thick: 0, thin: 0, sdv: 0, draw: 0, air: 0 } as Record<Bucket, number>;
  const after = { ...before };
  let tb = 0, ta = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (!baseMask[i]) continue;
    const a = assign[i];
    const w = range[i];
    if (!a || !(w > 0)) continue;
    before[a.bucket] += w; tb += w;
    if (!heroM[COMBO_HI[i]] && !heroM[COMBO_LO[i]]) { after[a.bucket] += w; ta += w; }
  }
  for (const b of BUCKETS) { before[b] = tb > 0 ? before[b] / tb : 0; after[b] = ta > 0 ? after[b] / ta : 0; }
  return { before, after, totalBefore: tb, totalAfter: ta };
}

export interface BlockerExplanation { headline: string; lines: string[] }

const pc = (x: number) => `${(x * 100).toFixed(1)}%`;

/** Plain-language blocker explanation for hero's hand against an opponent's assigned range. */
export function explainBlockers(board: Card[], hero: Card[], range: Weights, assign: (BucketAssignment | null)[], baseMask: Uint8Array): BlockerExplanation {
  const lines: string[] = [];
  const shift = compositionShift(range, assign, baseMask, hero);
  const removed = shift.totalBefore - shift.totalAfter;
  lines.push(`Your ${hero.map(cardToPretty).join('')} removes ${removed.toFixed(2)} weighted combos (${pc(shift.totalBefore > 0 ? removed / shift.totalBefore : 0)}) from the opponent's assigned range.`);
  const value = (r: Record<Bucket, number>) => r.cpfs + r.thick + r.thin;
  const bluff = (r: Record<Bucket, number>) => r.air + r.draw;
  const vB = value(shift.before), vA = value(shift.after), bB = bluff(shift.before), bA = bluff(shift.after);
  lines.push(`Value share (CPFS + thick + thin): ${pc(vB)} → ${pc(vA)}. Air + draws share: ${pc(bB)} → ${pc(bA)}.`);
  for (const h of hero) {
    let wRem = 0;
    const kinds = { value: 0, bluff: 0, sdv: 0 };
    for (let i = 0; i < NUM_COMBOS; i++) {
      if (!baseMask[i] || !(range[i] > 0)) continue;
      if (COMBO_HI[i] !== h && COMBO_LO[i] !== h) continue;
      const a = assign[i];
      if (!a) continue;
      wRem += range[i];
      if (a.bucket === 'air' || a.bucket === 'draw') kinds.bluff += range[i];
      else if (a.bucket === 'sdv') kinds.sdv += range[i];
      else kinds.value += range[i];
    }
    lines.push(`${cardToPretty(h)} blocks ${wRem.toFixed(2)} weighted combos: ${kinds.value.toFixed(2)} value, ${kinds.sdv.toFixed(2)} showdown-value, ${kinds.bluff.toFixed(2)} air/draws.`);
  }
  let headline: string;
  if (vA < vB - 0.01) headline = 'Blocks value more than bluffs: removal makes the opponent range relatively weaker (helps bluff-catching).';
  else if (vA > vB + 0.01) headline = 'Blocks bluffs more than value: removal makes the opponent range relatively stronger (hurts bluff-catching; good for bluffing if those are the hands that fold).';
  else headline = 'Card removal is roughly neutral against this range.';
  lines.push('A blocker changes the composition of the opponent range; it does not by itself make any action profitable. Weigh it against equity, pot odds and how the opponent actually plays.');
  return { headline, lines };
}

export interface CounterfactualRow {
  hand: Card[];
  label: string;
  removed: number;
  valueShareAfter: number;
  bluffShareAfter: number;
  nutCombosRemaining: number;
  equityVsRange: number | null;
}

/** Compare several hero holdings against the same opponent range (river equity exact; earlier streets made-hand strength only). */
export function counterfactualBlockers(board: Card[], candidates: Card[][], range: Weights, assign: (BucketAssignment | null)[], baseMask: Uint8Array): CounterfactualRow[] {
  const ctx = boardContext(board);
  return candidates.map((hand) => {
    const sh = compositionShift(range, assign, baseMask, hand);
    const heroM = new Uint8Array(52);
    for (const c of hand) heroM[c] = 1;
    let nut = 0, win = 0, tot = 0;
    const hs = hand.length === 2 ? evaluateHand(hand[0], hand[1], board) : -1;
    for (const i of ctx.sortedPossible) {
      if (!baseMask[i] || heroM[COMBO_HI[i]] || heroM[COMBO_LO[i]]) continue;
      const w = range[i];
      if (!(w > 0)) continue;
      if (ctx.scores[i] === ctx.nutScore) nut += w;
      if (hs >= 0) { tot += w; win += hs > ctx.scores[i] ? w : hs === ctx.scores[i] ? w / 2 : 0; }
    }
    return {
      hand, label: hand.map(cardToPretty).join(''), removed: sh.totalBefore - sh.totalAfter,
      valueShareAfter: sh.after.cpfs + sh.after.thick + sh.after.thin, bluffShareAfter: sh.after.air + sh.after.draw,
      nutCombosRemaining: nut, equityVsRange: hs >= 0 && tot > 0 && board.length === 5 ? win / tot : null,
    };
  });
}

export function listBlockedCombos(range: Weights, baseMask: Uint8Array, hero: Card[]): { combo: number; weight: number; label: string }[] {
  const out: { combo: number; weight: number; label: string }[] = [];
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (!baseMask[i] || !(range[i] > 0)) continue;
    if (hero.includes(COMBO_HI[i]) || hero.includes(COMBO_LO[i])) out.push({ combo: i, weight: range[i], label: comboToPretty(i) });
  }
  return out.sort((x, y) => y.weight - x.weight);
}
