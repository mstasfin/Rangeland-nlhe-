/**
 * Weighted range engine.
 *
 * A range is a Float64Array of 1,326 weights in [0,1], one per combo.
 * Weights are kept at full precision; rounding happens only in the UI.
 *
 * Four distinct states of a combo are tracked separately:
 *   1. impossible   – contains a known card (hero, board, exposed dead card)
 *   2. zero weight  – possible but assigned weight 0
 *   3. live         – possible with weight > 0
 *   4. hidden       – excluded from a VISUAL filter only (never stored here)
 *
 * Card removal never overwrites the stored weight: the "effective" weight is
 * weight × possible. Removing a board card therefore restores the combo.
 */
import { Card, assertUniqueCards } from './cards';
import { NUM_COMBOS, COMBO_HI, COMBO_LO, CLASS_COMBOS, NUM_CLASSES, ComboId } from './combos';

export type Weights = Float64Array;

export const EPS = 1e-12;

export function emptyRange(): Weights {
  return new Float64Array(NUM_COMBOS);
}
export function fullRange(): Weights {
  return new Float64Array(NUM_COMBOS).fill(1);
}
export function cloneRange(w: Weights): Weights {
  return new Float64Array(w);
}

export function clampWeight(x: number): number {
  if (!Number.isFinite(x)) throw new RangeError(`Invalid weight ${x}`);
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** 1 = combo is physically possible given the known cards; 0 = impossible. */
export function possibleMask(knownCards: readonly Card[]): Uint8Array {
  assertUniqueCards(knownCards);
  const dead = new Uint8Array(52);
  for (const c of knownCards) dead[c] = 1;
  const m = new Uint8Array(NUM_COMBOS);
  for (let i = 0; i < NUM_COMBOS; i++) m[i] = dead[COMBO_HI[i]] || dead[COMBO_LO[i]] ? 0 : 1;
  return m;
}

export function countPossible(knownCards: readonly Card[]): number {
  const m = possibleMask(knownCards);
  let n = 0;
  for (let i = 0; i < NUM_COMBOS; i++) n += m[i];
  return n;
}

/** Effective weights (card removal applied). */
export function effectiveWeights(w: Weights, mask: Uint8Array | null): Weights {
  const out = new Float64Array(NUM_COMBOS);
  for (let i = 0; i < NUM_COMBOS; i++) out[i] = mask && !mask[i] ? 0 : w[i];
  return out;
}

export type ComboState = 'impossible' | 'zero' | 'live';
export function comboState(w: Weights, mask: Uint8Array | null, id: ComboId): ComboState {
  if (mask && !mask[id]) return 'impossible';
  return w[id] > EPS ? 'live' : 'zero';
}

export interface RangeStats {
  /** possible combos with weight > 0 */
  rawCombos: number;
  /** sum of effective weights */
  weightedCombos: number;
  /** combos that are physically possible */
  possibleCombos: number;
  /** weighted combos / 1326 (classical "range %", ignores card removal) */
  percentOfAllHands: number;
  /** weighted combos / possible combos */
  percentOfPossible: number;
}

export function rangeStats(w: Weights, mask: Uint8Array | null): RangeStats {
  let raw = 0, sum = 0, possible = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (mask && !mask[i]) continue;
    possible++;
    const x = w[i];
    if (x > EPS) {
      raw++;
      sum += x;
    }
  }
  return {
    rawCombos: raw,
    weightedCombos: sum,
    possibleCombos: possible,
    percentOfAllHands: sum / NUM_COMBOS,
    percentOfPossible: possible > 0 ? sum / possible : 0,
  };
}

export function totalWeight(w: Weights, mask: Uint8Array | null = null): number {
  let s = 0;
  for (let i = 0; i < NUM_COMBOS; i++) if (!mask || mask[i]) s += w[i];
  return s;
}

/**
 * Normalized probability of each combo: weight / Σ weights.
 * Returns an all-zero array (never NaN) if the range is empty.
 */
export function normalize(w: Weights, mask: Uint8Array | null = null): Weights {
  const out = new Float64Array(NUM_COMBOS);
  const total = totalWeight(w, mask);
  if (total <= EPS) return out;
  for (let i = 0; i < NUM_COMBOS; i++) if (!mask || mask[i]) out[i] = w[i] / total;
  return out;
}

/** Element-wise product: new weight = previous weight × P(action | combo). */
export function multiply(w: Weights, factor: Weights): Weights {
  const out = new Float64Array(NUM_COMBOS);
  for (let i = 0; i < NUM_COMBOS; i++) out[i] = w[i] * factor[i];
  return out;
}

/** Sequential weighting: w0 × f1 × f2 × … (scalar helper used by explanations & tests). */
export function chainWeight(initial: number, frequencies: readonly number[]): number {
  let w = initial;
  for (const f of frequencies) {
    if (f < 0 || f > 1 || !Number.isFinite(f)) throw new RangeError(`Frequency ${f} outside [0,1]`);
    w *= f;
  }
  return w;
}

/** Average weight of a class over possible combos (null if all impossible). */
export function classWeight(w: Weights, mask: Uint8Array | null, cls: number): number | null {
  let s = 0, n = 0;
  for (const id of CLASS_COMBOS[cls]) {
    if (mask && !mask[id]) continue;
    s += w[id];
    n++;
  }
  return n === 0 ? null : s / n;
}

export function classWeights(w: Weights, mask: Uint8Array | null): (number | null)[] {
  const out: (number | null)[] = [];
  for (let c = 0; c < NUM_CLASSES; c++) out.push(classWeight(w, mask, c));
  return out;
}

export function setClassWeight(w: Weights, cls: number, weight: number): void {
  const x = clampWeight(weight);
  for (const id of CLASS_COMBOS[cls]) w[id] = x;
}

export function rangesEqual(a: Weights, b: Weights, tol = 1e-12): boolean {
  for (let i = 0; i < NUM_COMBOS; i++) if (Math.abs(a[i] - b[i]) > tol) return false;
  return true;
}

/** Serialize sparse: [[comboId, weight], …] for non-zero weights. */
export function toSparse(w: Weights): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < NUM_COMBOS; i++) if (w[i] !== 0) out.push([i, w[i]]);
  return out;
}
export function fromSparse(s: readonly [number, number][]): Weights {
  const w = emptyRange();
  for (const [i, x] of s) {
    if (!Number.isInteger(i) || i < 0 || i >= NUM_COMBOS) throw new RangeError(`Bad combo id ${i}`);
    w[i] = clampWeight(x);
  }
  return w;
}
