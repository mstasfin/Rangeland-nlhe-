/**
 * Six-bucket classification: CPFS, Thick Value, Thin Value, SDV, Draws, Air.
 *
 * Each combo gets exactly ONE primary bucket (no double counting) plus any
 * number of overlapping secondary tags (made-hand, draw and blocker tags).
 *
 * The assignment is situational. Inputs:
 *   - board / street (made hand + draws, exact outs)
 *   - counter range: the range this combo is measured against (opponent's
 *     tracked range, or uniform random when none is available)
 *   - stack-to-pot ratio (CPFS threshold tightens as stacks get deeper)
 *   - opponent profile calling tendency (thin-value threshold)
 * Thresholds are user-editable. Manual overrides take precedence.
 *
 * These rules are transparent heuristics for study, not solver output.
 */
import { Card } from './cards';
import { COMBO_HI, COMBO_LO, NUM_COMBOS, comboToPretty } from './combos';
import { BoardContext, boardContext, describeCombo, HandInfo, MadeTag, DrawTag, MADE_TAG_LABELS, DRAW_TAG_LABELS } from './handinfo';
import { Weights } from './range';

export const BUCKETS = ['cpfs', 'thick', 'thin', 'sdv', 'draw', 'air'] as const;
export type Bucket = (typeof BUCKETS)[number];
export const BUCKET_LABELS: Record<Bucket, string> = {
  cpfs: 'CPFS', thick: 'Thick value', thin: 'Thin value', sdv: 'SDV', draw: 'Draws', air: 'Air',
};
export const BUCKET_LONG: Record<Bucket, string> = {
  cpfs: 'Can Play For Stacks', thick: 'Thick Value', thin: 'Thin Value', sdv: 'Showdown Value', draw: 'Draws', air: 'Air',
};

export type BlockerTag = 'nutBlocker' | 'valueBlocker' | 'bluffBlocker' | 'bluffUnblocker';
export const BLOCKER_TAG_LABELS: Record<BlockerTag, string> = {
  nutBlocker: 'Nut blocker', valueBlocker: 'Value blocker', bluffBlocker: 'Bluff blocker', bluffUnblocker: 'Bluff unblocker',
};
export type SecondaryTag = MadeTag | DrawTag | BlockerTag;
export function tagLabel(t: SecondaryTag): string {
  return (MADE_TAG_LABELS as Record<string, string>)[t] ?? (DRAW_TAG_LABELS as Record<string, string>)[t] ?? BLOCKER_TAG_LABELS[t as BlockerTag];
}

export interface BucketThresholds {
  /** strength vs counter range needed for CPFS at SPR ≤ 2.5 / ≤ 6 / > 6 */
  cpfsLowSpr: number;
  cpfsMidSpr: number;
  cpfsHighSpr: number;
  thick: number;
  thin: number;
  sdv: number;
  /** exact outs to straight+ (flop/turn) that make a hand a Draw */
  drawOuts: number;
  /** how much the thin threshold drops vs. a maximal calling-tendency opponent */
  thinCallingAdjust: number;
}

export const DEFAULT_THRESHOLDS: BucketThresholds = {
  cpfsLowSpr: 0.8, cpfsMidSpr: 0.92, cpfsHighSpr: 0.975, thick: 0.75, thin: 0.55, sdv: 0.3, drawOuts: 8, thinCallingAdjust: 0.08,
};

export interface BucketContext {
  board: Card[];
  counterRange?: Weights | null;
  spr?: number;
  /** 0..1, opponent's tendency to call (from profile); 0.5 = neutral */
  opponentCalling?: number;
  thresholds?: BucketThresholds;
  overrides?: Record<number, Bucket>;
}

export interface BucketAssignment {
  combo: number;
  bucket: Bucket;
  strength: number;      // vs counter range
  info: HandInfo;
  tags: SecondaryTag[];
  reason: string;
  overridden: boolean;
}

/**
 * Strength of every live combo against a counter range on the current board:
 * Σ w_b [beats] + ½ Σ w_b [ties] over compatible b, divided by Σ compatible w_b.
 * Exact card removal via the same inclusion–exclusion sweep as the equity engine.
 */
export function strengthVsRange(ctx: BoardContext, counter: Weights | null): Float64Array {
  const out = new Float64Array(NUM_COMBOS).fill(NaN);
  const list = ctx.sortedPossible; // ascending score
  const w = (i: number) => (counter ? counter[i] : 1);
  const allCard = new Float64Array(52);
  let all = 0;
  for (const i of list) { const x = w(i); all += x; allCard[COMBO_HI[i]] += x; allCard[COMBO_LO[i]] += x; }
  const lessCard = new Float64Array(52), tieCard = new Float64Array(52);
  let less = 0;
  let g = 0;
  const n = list.length;
  const s = ctx.scores;
  while (g < n) {
    let h = g;
    while (h < n && s[list[h]] === s[list[g]]) h++;
    let tie = 0;
    for (let t = g; t < h; t++) { const i = list[t], x = w(i); tie += x; tieCard[COMBO_HI[i]] += x; tieCard[COMBO_LO[i]] += x; }
    for (let t = g; t < h; t++) {
      const i = list[t], a = COMBO_HI[i], b = COMBO_LO[i];
      const L = less - lessCard[a] - lessCard[b];
      const T = tie - tieCard[a] - tieCard[b] + w(i);
      const D = all - allCard[a] - allCard[b] + w(i);
      out[i] = D > 1e-12 ? (L + T / 2) / D : NaN;
    }
    for (let t = g; t < h; t++) {
      const i = list[t], a = COMBO_HI[i], b = COMBO_LO[i], x = w(i);
      tieCard[a] = 0; tieCard[b] = 0;
      less += x; lessCard[a] += x; lessCard[b] += x;
    }
    g = h;
  }
  return out;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function classifyRange(weights: Weights | null, bctx: BucketContext): (BucketAssignment | null)[] {
  const ctx = boardContext(bctx.board);
  const T = bctx.thresholds ?? DEFAULT_THRESHOLDS;
  const spr = bctx.spr ?? 6;
  const strength = strengthVsRange(ctx, bctx.counterRange ?? null);
  const counterLabel = bctx.counterRange ? "the opponent's current range" : 'a uniform random hand';
  const calling = bctx.opponentCalling ?? 0.5;
  const thinT = T.thin - (calling - 0.5) * 2 * T.thinCallingAdjust;
  const cpfsT = spr <= 2.5 ? T.cpfsLowSpr : spr <= 6 ? T.cpfsMidSpr : T.cpfsHighSpr;
  const cpfsMinLevel = spr <= 2.5 ? 3 : spr <= 6 ? 4 : 5;
  const levelName = ['', 'a pair', 'a pair', 'top pair / overpair', 'two pair', 'a set / trips', 'a straight or better'];

  // blocker reference: counter range split into value (raw strength ≥ thick) and bluff candidates (no made hand / draws)
  const blk = blockerReference(ctx, bctx.counterRange ?? null, T);

  const out: (BucketAssignment | null)[] = new Array(NUM_COMBOS).fill(null);
  for (const i of ctx.sortedPossible) {
    if (weights && !(weights[i] > 0)) continue;
    const info = describeCombo(ctx, i);
    const hs = strength[i];
    const tags: SecondaryTag[] = [...info.made.filter((t) => t !== 'noMadeHand' && t !== 'boardPaired'), ...info.draws];
    tags.push(...blockerTagsFor(i, blk));
    let bucket: Bucket;
    let reason: string;
    const river = ctx.street === 'river';
    const outs = info.strongOuts;
    const drawEq = river ? 0 : Math.min(1, outs * (ctx.street === 'flop' ? 0.04 : 0.02));
    if (Number.isNaN(hs)) {
      bucket = 'air';
      reason = 'No compatible combinations in the counter range; strength undefined.';
    } else if (hs >= cpfsT && info.madeLevel >= cpfsMinLevel) {
      bucket = 'cpfs';
      reason = `${info.label} beats ${pct(hs)} of ${counterLabel}. With SPR ${spr.toFixed(1)}, CPFS requires ≥ ${pct(cpfsT)} and at least ${levelName[cpfsMinLevel]}.`;
    } else if (!river && spr <= 2.5 && outs >= 12 && info.draws.includes('comboDraw')) {
      bucket = 'cpfs';
      reason = `Combo draw with ${outs} exact outs (~${pct(drawEq)} to hit by the river, rule of ${ctx.street === 'flop' ? 4 : 2}) at low SPR ${spr.toFixed(1)}: can get stacks in.`;
    } else if (hs >= T.thick && info.madeLevel >= 1) {
      bucket = 'thick';
      reason = `${info.label} beats ${pct(hs)} of ${counterLabel} (Thick ≥ ${pct(T.thick)})` + (hs >= cpfsT ? `, but at SPR ${spr.toFixed(1)} it is below the hand-class bar for CPFS (${levelName[cpfsMinLevel]}).` : ', below the CPFS bar for this SPR.');
    } else if (hs >= thinT && info.madeLevel >= 1) {
      bucket = 'thin';
      reason = `${info.label} beats ${pct(hs)} of ${counterLabel} (Thin ≥ ${pct(thinT)}${calling !== 0.5 ? `, adjusted for opponent calling tendency ${pct(calling)}` : ''}).`;
    } else if (!river && outs >= T.drawOuts) {
      bucket = 'draw';
      reason = `${info.draws.map((d) => DRAW_TAG_LABELS[d]).join(', ') || 'Draw'}: ${outs} exact outs to a straight or better (~${pct(drawEq)} by the river). Current made-hand strength ${pct(hs)} is below Thin value.`;
    } else if (hs >= T.sdv && (info.madeLevel >= 1 || info.made.includes('aceHigh') || info.made.includes('kingHigh') || info.made.includes('overcards') || info.made.includes('playsBoard'))) {
      bucket = 'sdv';
      reason = `${info.label} beats ${pct(hs)} of ${counterLabel}: enough to win some showdowns (SDV ≥ ${pct(T.sdv)}) but not enough to bet for value.`;
    } else if (!river && outs >= 4) {
      bucket = 'draw';
      reason = `Weak draw (${outs} exact outs, ~${pct(drawEq)}) with little showdown value (${pct(hs)}).`;
    } else {
      bucket = 'air';
      reason = `${info.label}: beats only ${pct(hs)} of ${counterLabel}` + (river ? ' with no cards to come.' : ` and has ${outs} outs to a straight or better.`);
    }
    let overridden = false;
    const ov = bctx.overrides?.[i];
    if (ov && ov !== bucket) {
      reason = `Manual override → ${BUCKET_LABELS[ov]} (engine suggested ${BUCKET_LABELS[bucket]}: ${reason})`;
      bucket = ov;
      overridden = true;
    }
    out[i] = { combo: i, bucket, strength: hs, info, tags, reason, overridden };
  }
  return out;
}

interface BlockerRef {
  total: number;
  value: number;
  bluff: number;
  nut: number;
  vCard: Float64Array; bCard: Float64Array; nCard: Float64Array; aCard: Float64Array;
  vCombo: Float64Array; bCombo: Float64Array; nCombo: Float64Array; aCombo: Float64Array;
}

function blockerReference(ctx: BoardContext, counter: Weights | null, T: BucketThresholds): BlockerRef {
  const r: BlockerRef = {
    total: 0, value: 0, bluff: 0, nut: 0,
    vCard: new Float64Array(52), bCard: new Float64Array(52), nCard: new Float64Array(52), aCard: new Float64Array(52),
    vCombo: new Float64Array(NUM_COMBOS), bCombo: new Float64Array(NUM_COMBOS), nCombo: new Float64Array(NUM_COMBOS), aCombo: new Float64Array(NUM_COMBOS),
  };
  for (const i of ctx.sortedPossible) {
    const w = counter ? counter[i] : 1;
    if (!(w > 0)) continue;
    const a = COMBO_HI[i], b = COMBO_LO[i];
    const raw = ctx.rawStrength[i];
    const isNut = ctx.scores[i] === ctx.nutScore;
    const isValue = raw >= T.thick;
    const info = raw < 0.5 ? describeCombo(ctx, i) : null;
    const isBluff = !!info && info.madeLevel === 0;
    r.total += w; r.aCard[a] += w; r.aCard[b] += w; r.aCombo[i] = w;
    if (isValue) { r.value += w; r.vCard[a] += w; r.vCard[b] += w; r.vCombo[i] = w; }
    if (isBluff) { r.bluff += w; r.bCard[a] += w; r.bCard[b] += w; r.bCombo[i] = w; }
    if (isNut) { r.nut += w; r.nCard[a] += w; r.nCard[b] += w; r.nCombo[i] = w; }
  }
  return r;
}

function blockerTagsFor(i: number, r: BlockerRef): BlockerTag[] {
  if (r.total <= 0) return [];
  const a = COMBO_HI[i], b = COMBO_LO[i];
  const rem = (card: Float64Array, combo: Float64Array) => card[a] + card[b] - combo[i];
  const remAll = rem(r.aCard, r.aCombo);
  const left = r.total - remAll;
  if (left <= 0) return [];
  const tags: BlockerTag[] = [];
  if (r.nut > 0 && rem(r.nCard, r.nCombo) / r.nut >= 0.25) tags.push('nutBlocker');
  const vBefore = r.value / r.total, vAfter = (r.value - rem(r.vCard, r.vCombo)) / left;
  const bBefore = r.bluff / r.total, bAfter = (r.bluff - rem(r.bCard, r.bCombo)) / left;
  if (vBefore > 0 && vAfter < vBefore * 0.9) tags.push('valueBlocker');
  if (bBefore > 0 && bAfter < bBefore * 0.92) tags.push('bluffBlocker');
  if (bBefore > 0 && bAfter > bBefore * 1.03) tags.push('bluffUnblocker');
  return tags;
}

export interface BucketSummary {
  weighted: Record<Bucket, number>;
  raw: Record<Bucket, number>;
  total: number;
}

export function summarizeBuckets(assign: (BucketAssignment | null)[], weights: Weights | null, mask?: Uint8Array | null): BucketSummary {
  const weighted = { cpfs: 0, thick: 0, thin: 0, sdv: 0, draw: 0, air: 0 } as Record<Bucket, number>;
  const raw = { ...weighted };
  let total = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    const a = assign[i];
    if (!a) continue;
    if (mask && !mask[i]) continue;
    const w = weights ? weights[i] : 1;
    if (!(w > 0)) continue;
    weighted[a.bucket] += w;
    raw[a.bucket] += 1;
    total += w;
  }
  return { weighted, raw, total };
}

export function explainBucket(a: BucketAssignment): string {
  return `${comboToPretty(a.combo)} → ${BUCKET_LONG[a.bucket]}. ${a.reason}`;
}
