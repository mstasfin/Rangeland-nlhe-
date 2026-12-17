/**
 * Range comparison and predictive-analysis helpers.
 *
 * Compares a "predicted" range against a "reference" range (solver import,
 * illustrative baseline or the engine's estimated real-world range) and
 * lists exactly where they disagree.
 */
import { CLASS_COMBOS, CLASS_NAMES, NUM_CLASSES, NUM_COMBOS, comboToPretty } from './combos';
import { BucketAssignment, Bucket, BUCKETS } from './buckets';
import { Weights } from './range';

export interface ComparisonReport {
  /** weighted Jaccard similarity Σmin / Σmax (1 = identical) */
  similarity: number;
  predictedWeight: number;
  referenceWeight: number;
  /** predicted 0 (or < 1%) but reference ≥ threshold */
  eliminated: { combo: number; ref: number }[];
  /** predicted > reference + tolerance */
  overestimated: { combo: number; pred: number; ref: number }[];
  /** predicted < reference − tolerance */
  underestimated: { combo: number; pred: number; ref: number }[];
  /** predicted > 0 but reference 0 */
  excess: { combo: number; pred: number }[];
  classDiffs: { cls: number; name: string; pred: number; ref: number; diff: number }[];
  bucketErrors?: Record<Bucket, { pred: number; ref: number }>;
  overlookedBluffs: number[];
  overlookedValue: number[];
}

export function compareRanges(pred: Weights, ref: Weights, mask: Uint8Array | null, opts: { tolerance?: number; assignments?: (BucketAssignment | null)[] | null } = {}): ComparisonReport {
  const tol = opts.tolerance ?? 0.25;
  let mn = 0, mx = 0, pw = 0, rw = 0;
  const rep: ComparisonReport = {
    similarity: 1, predictedWeight: 0, referenceWeight: 0, eliminated: [], overestimated: [], underestimated: [], excess: [],
    classDiffs: [], overlookedBluffs: [], overlookedValue: [],
  };
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (mask && !mask[i]) continue;
    const p = pred[i], r = ref[i];
    mn += Math.min(p, r); mx += Math.max(p, r); pw += p; rw += r;
    if (p < 0.01 && r >= 0.05) rep.eliminated.push({ combo: i, ref: r });
    else if (p > 0 && r === 0) rep.excess.push({ combo: i, pred: p });
    else if (p - r > tol) rep.overestimated.push({ combo: i, pred: p, ref: r });
    else if (r - p > tol) rep.underestimated.push({ combo: i, pred: p, ref: r });
    const a = opts.assignments?.[i];
    if (a && p < 0.01 && r >= 0.05) {
      if (a.bucket === 'air' || a.bucket === 'draw') rep.overlookedBluffs.push(i);
      if (a.bucket === 'cpfs' || a.bucket === 'thick' || a.bucket === 'thin') rep.overlookedValue.push(i);
    }
  }
  rep.similarity = mx > 0 ? mn / mx : 1;
  rep.predictedWeight = pw;
  rep.referenceWeight = rw;
  for (let c = 0; c < NUM_CLASSES; c++) {
    let p = 0, r = 0, n = 0;
    for (const id of CLASS_COMBOS[c]) { if (mask && !mask[id]) continue; p += pred[id]; r += ref[id]; n++; }
    if (n === 0) continue;
    if (Math.abs(p - r) > 1e-9) rep.classDiffs.push({ cls: c, name: CLASS_NAMES[c], pred: p, ref: r, diff: p - r });
  }
  rep.classDiffs.sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff));
  if (opts.assignments) {
    const be = {} as Record<Bucket, { pred: number; ref: number }>;
    for (const b of BUCKETS) be[b] = { pred: 0, ref: 0 };
    for (let i = 0; i < NUM_COMBOS; i++) {
      const a = opts.assignments[i];
      if (!a || (mask && !mask[i])) continue;
      be[a.bucket].pred += pred[i]; be[a.bucket].ref += ref[i];
    }
    for (const b of BUCKETS) { be[b].pred = pw > 0 ? be[b].pred / pw : 0; be[b].ref = rw > 0 ? be[b].ref / rw : 0; }
    rep.bucketErrors = be;
  }
  return rep;
}

export const comboLabel = comboToPretty;

/** Scenario adjustments ("what if the opponent underbluffs?") as per-bucket multipliers. */
export const SCENARIOS: { id: string; name: string; mult: Partial<Record<Bucket, number>>; note: string }[] = [
  { id: 'underbluff', name: 'Opponent underbluffs', mult: { air: 0.4, draw: 0.6 }, note: 'Air ×0.4, draws ×0.6' },
  { id: 'overbluff', name: 'Opponent overbluffs', mult: { air: 1.8, draw: 1.4 }, note: 'Air ×1.8 (capped at 1), draws ×1.4' },
  { id: 'overcall', name: 'Opponent overcalls', mult: { sdv: 1.5, thin: 1.2, air: 1.3 }, note: 'SDV ×1.5, thin ×1.2, air ×1.3' },
  { id: 'slowplay', name: 'Opponent slow-plays premiums', mult: { cpfs: 1.6, thick: 1.2 }, note: 'CPFS ×1.6, thick ×1.2' },
  { id: 'drawsAggro', name: 'Draws played aggressively', mult: { draw: 1.7 }, note: 'Draws ×1.7' },
  { id: 'drawsPassive', name: 'Draws played passively', mult: { draw: 0.5 }, note: 'Draws ×0.5' },
];

export function applyScenario(w: Weights, assign: (BucketAssignment | null)[], mult: Partial<Record<Bucket, number>>): Weights {
  const out = new Float64Array(NUM_COMBOS);
  for (let i = 0; i < NUM_COMBOS; i++) {
    const a = assign[i];
    const m = a ? mult[a.bucket] ?? 1 : 1;
    out[i] = Math.min(1, w[i] * m);
  }
  return out;
}
