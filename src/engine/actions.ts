/**
 * Postflop action-frequency models.
 *
 * An ActionModel is a STRATEGY at one decision node: for every combo it
 * defines a probability distribution over the legal actions (summing to 1).
 * Combos are matched against an ordered rule list — the FIRST matching rule
 * wins — otherwise the default distribution applies.
 *
 * Observing an action multiplies each combo's weight by
 * P(observed action | combo) taken from that distribution.
 *
 * Auto models are generated from the opponent profile: per-bucket
 * propensities scaled ("calibrated") so the range-wide frequency equals the
 * profile's stat (e.g. flop c-bet 55%). They are editable starting
 * assumptions, not strategy recommendations.
 */
import { NUM_COMBOS } from './combos';
import { Bucket, BucketAssignment, BUCKETS, BUCKET_LABELS, SecondaryTag, tagLabel } from './buckets';
import { FilterExpr, evaluateFilter, describeFilter, FilterContext } from './filters';
import { parseRange } from './parser';
import { PlayerProfile, stat, EstimateLevel } from './profiles';
import { Street } from './game';

export type PostflopKind = 'fold' | 'check' | 'call' | 'bet' | 'raise';
export const POSTFLOP_KINDS: PostflopKind[] = ['fold', 'check', 'call', 'bet', 'raise'];

export type RuleTarget =
  | { kind: 'all' }
  | { kind: 'bucket'; bucket: Bucket }
  | { kind: 'tag'; tag: SecondaryTag }
  | { kind: 'notation'; text: string }
  | { kind: 'filter'; expr: FilterExpr };

export interface FrequencyRule {
  id: string;
  target: RuleTarget;
  freqs: Partial<Record<PostflopKind, number>>;
  note?: string;
}

export interface ActionModel {
  source: 'auto' | 'user' | 'solver';
  actions: PostflopKind[];
  observed: PostflopKind;
  rules: FrequencyRule[];
  defaultFreqs: Partial<Record<PostflopKind, number>>;
  description: string[];
  /** solver-imported per-combo frequency for the observed action (overrides rules) */
  perCombo?: [number, number][];
}

export const TOL = 1e-6;

export function targetLabel(t: RuleTarget): string {
  switch (t.kind) {
    case 'all': return 'Entire range';
    case 'bucket': return `Bucket: ${BUCKET_LABELS[t.bucket]}`;
    case 'tag': return `Tag: ${tagLabel(t.tag)}`;
    case 'notation': return `Hands: ${t.text}`;
    case 'filter': return `Filter: ${describeFilter(t.expr)}`;
  }
}

export function distributionError(freqs: Partial<Record<PostflopKind, number>>, actions: PostflopKind[]): string | null {
  let sum = 0;
  for (const a of actions) {
    const f = freqs[a] ?? 0;
    if (!Number.isFinite(f) || f < -TOL || f > 1 + TOL) return `${a} frequency ${f} is outside 0–100%`;
    sum += f;
  }
  for (const k of Object.keys(freqs) as PostflopKind[]) {
    if (!actions.includes(k) && (freqs[k] ?? 0) > TOL) return `${k} is not a legal action here`;
  }
  if (Math.abs(sum - 1) > 1e-4) return `Frequencies sum to ${(sum * 100).toFixed(2)}%, not 100%`;
  return null;
}

/** Validate a model: every distribution must be legal and sum to 100%. */
export function validateModel(m: ActionModel): string[] {
  const errs: string[] = [];
  if (!m.actions.includes(m.observed)) errs.push(`Observed action ${m.observed} is not legal at this node`);
  const d = distributionError(m.defaultFreqs, m.actions);
  if (d) errs.push(`Default: ${d}`);
  m.rules.forEach((r, i) => {
    const e = distributionError(r.freqs, m.actions);
    if (e) errs.push(`Rule ${i + 1} (${targetLabel(r.target)}): ${e}`);
    if (r.target.kind === 'notation') {
      try { parseRange(r.target.text); } catch (x) { errs.push(`Rule ${i + 1}: ${(x as Error).message}`); }
    }
  });
  if (m.perCombo) for (const [id, f] of m.perCombo) if (!(f >= 0 && f <= 1)) errs.push(`Combo ${id}: frequency ${f} out of range`);
  return errs;
}

export class InvalidModelError extends Error {}

export interface ModelEvalContext extends FilterContext {
  assignments: (BucketAssignment | null)[] | null;
}

export interface ModelResult { factor: Float64Array; ruleIdx: Int16Array; ruleLabels: string[] }

/** P(observed | combo) for every combo. Throws InvalidModelError on invalid distributions. */
export function evaluateModel(m: ActionModel, ctx: ModelEvalContext): ModelResult {
  const errs = validateModel(m);
  if (errs.length) throw new InvalidModelError(errs.join('; '));
  const factor = new Float64Array(NUM_COMBOS);
  const ruleIdx = new Int16Array(NUM_COMBOS).fill(-1);
  const masks = m.rules.map((r) => ruleMask(r.target, ctx));
  const def = m.defaultFreqs[m.observed] ?? 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    let f = def;
    for (let r = 0; r < masks.length; r++) {
      if (masks[r][i]) { f = m.rules[r].freqs[m.observed] ?? 0; ruleIdx[i] = r; break; }
    }
    factor[i] = f;
  }
  if (m.perCombo) for (const [id, f] of m.perCombo) { factor[id] = f; ruleIdx[id] = -2; }
  const ruleLabels = m.rules.map((r) => targetLabel(r.target) + (r.note ? ` — ${r.note}` : ''));
  return { factor, ruleIdx, ruleLabels };
}

function ruleMask(t: RuleTarget, ctx: ModelEvalContext): Uint8Array {
  const out = new Uint8Array(NUM_COMBOS);
  switch (t.kind) {
    case 'all': return out.fill(1);
    case 'bucket': for (let i = 0; i < NUM_COMBOS; i++) out[i] = ctx.assignments?.[i]?.bucket === t.bucket ? 1 : 0; return out;
    case 'tag': for (let i = 0; i < NUM_COMBOS; i++) out[i] = ctx.assignments?.[i]?.tags.includes(t.tag) ? 1 : 0; return out;
    case 'notation': { const w = parseRange(t.text); for (let i = 0; i < NUM_COMBOS; i++) out[i] = w[i] > 0 ? 1 : 0; return out; }
    case 'filter': return evaluateFilter(t.expr, ctx);
  }
}

/** Fill unspecified actions so a distribution sums to 1 (remainder split equally). */
export function completeDistribution(freqs: Partial<Record<PostflopKind, number>>, actions: PostflopKind[], fixed: PostflopKind[]): Partial<Record<PostflopKind, number>> {
  const out: Partial<Record<PostflopKind, number>> = {};
  let used = 0;
  for (const a of fixed) { out[a] = Math.max(0, Math.min(1, freqs[a] ?? 0)); used += out[a]!; }
  const rest = actions.filter((a) => !fixed.includes(a));
  if (used > 1) { for (const a of fixed) out[a] = out[a]! / used; used = 1; }
  const prevRest = rest.reduce((s, a) => s + (freqs[a] ?? 0), 0);
  for (const a of rest) out[a] = prevRest > 0 ? ((freqs[a] ?? 0) / prevRest) * (1 - used) : (1 - used) / rest.length;
  return out;
}

// ---------------------------------------------------------------------------
// Auto models from profile
// ---------------------------------------------------------------------------
export type PostflopLabel = 'cbet' | 'donk' | 'probe' | 'delayedCbet' | 'checkRaise' | 'bet' | 'raise' | 'call' | 'check' | 'fold' | 'overbet' | 'allin';

export interface AutoModelInput {
  street: Street;
  observed: PostflopKind;
  facingBet: boolean;
  /** bet faced (or made) as a fraction of the pot */
  sizeFraction: number;
  profile: PlayerProfile;
  level?: EstimateLevel;
  labels: PostflopLabel[];
  weights: Float64Array;
  mask: Uint8Array | null;
  assignments: (BucketAssignment | null)[];
  canRaise: boolean;
  floor: number;
}

function calibrate(prop: Record<Bucket, number>, share: Record<Bucket, number>, target: number, cap = 0.97): { k: number; achieved: number } {
  const avg = (k: number) => BUCKETS.reduce((s, b) => s + share[b] * Math.min(cap, k * prop[b]), 0);
  let lo = 0, hi = 50;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (avg(m) < target) lo = m; else hi = m; }
  return { k: lo, achieved: avg(lo) };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function autoPostflopModel(inp: AutoModelInput): ActionModel {
  const p = inp.profile, lv = inp.level ?? 'base';
  const T = p.tendencies;
  const share = { cpfs: 0, thick: 0, thin: 0, sdv: 0, draw: 0, air: 0 } as Record<Bucket, number>;
  let tot = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    const a = inp.assignments[i];
    if (!a || (inp.mask && !inp.mask[i])) continue;
    const w = inp.weights[i];
    if (!(w > 0)) continue;
    share[a.bucket] += w; tot += w;
  }
  if (tot > 0) for (const b of BUCKETS) share[b] /= tot;
  const desc: string[] = [`Auto model from profile "${p.name}" (${lv} estimates). Editable assumptions, not solver output.`];
  const rules: FrequencyRule[] = [];
  const clampF = (x: number) => Math.max(inp.floor, Math.min(1 - inp.floor, x));
  const river = inp.street === 'river';

  if (!inp.facingBet) {
    const actions: PostflopKind[] = ['check', 'bet'];
    const lab = inp.labels;
    let target: number;
    let src: string;
    if (lab.includes('cbet')) { target = stat(p, inp.street === 'flop' ? 'flopCbet' : inp.street === 'turn' ? 'turnCbet' : 'riverBet', lv); src = `${inp.street} c-bet`; }
    else if (lab.includes('donk') || lab.includes('probe')) { target = Math.max(stat(p, 'donk', lv), lab.includes('probe') ? 0.25 : 0); src = lab.includes('probe') ? 'probe (donk stat, min 25%)' : 'donk bet'; }
    else if (lab.includes('delayedCbet')) { target = stat(p, 'turnCbet', lv) * 0.6; src = 'delayed c-bet (60% of turn c-bet)'; }
    else { target = river ? stat(p, 'riverBet', lv) : 0.35; src = river ? 'river bet' : 'generic bet frequency 35%'; }
    const sizeAdj = inp.sizeFraction > 1 ? 0.5 + p.tendencies.overbet : 1;
    target = Math.min(0.95, target * sizeAdj);
    const bluffT = river ? T.riverBluff : T.bluffing;
    const prop: Record<Bucket, number> = {
      cpfs: 1 - 0.6 * T.slowplay, thick: 0.95, thin: 0.55 * (0.5 + T.thinValue), sdv: 0.2,
      draw: 0.6 * (0.5 + T.drawAggression), air: 0.45 * (0.5 + bluffT),
    };
    const { k, achieved } = calibrate(prop, share, target);
    desc.push(`Target ${src} frequency ${pct(target)}${sizeAdj !== 1 ? ` (overbet adj ×${sizeAdj.toFixed(2)})` : ''}; calibrated range-wide bet frequency ${pct(achieved)}.`);
    for (const b of BUCKETS) {
      const bet = clampF(Math.min(0.97, k * prop[b]));
      rules.push({ id: `auto-${b}`, target: { kind: 'bucket', bucket: b }, freqs: { bet, check: 1 - bet }, note: `bet propensity ${prop[b].toFixed(2)}` });
    }
    return { source: 'auto', actions, observed: inp.observed, rules, defaultFreqs: { check: 0.5, bet: 0.5 }, description: desc };
  }

  const actions: PostflopKind[] = inp.canRaise ? ['fold', 'call', 'raise'] : ['fold', 'call'];
  const baseFold = stat(p, 'foldToCbet', lv);
  const sizeF = Math.pow(0.6 / Math.max(0.1, inp.sizeFraction), 0.8 * T.sizingSensitivity);
  const cont = Math.max(0.05, Math.min(0.95, (1 - baseFold) * sizeF));
  desc.push(`Continue target ${pct(cont)} = (1 − fold-to-bet ${pct(baseFold)}) × size factor ${sizeF.toFixed(2)} for a ${pct(inp.sizeFraction)} pot bet.`);
  const callAdj = 0.6 + 0.8 * T.calling;
  const prop: Record<Bucket, number> = {
    cpfs: 1, thick: 0.97, thin: 0.85 * callAdj, sdv: 0.6 * callAdj, draw: river ? 0.1 : 0.75 * callAdj, air: 0.12 * callAdj,
  };
  const { k, achieved } = calibrate(prop, share, cont, 0.99);
  desc.push(`Calibrated continue frequency ${pct(achieved)} (calling tendency ${pct(T.calling)}).`);
  const raiseShare: Record<Bucket, number> = {
    cpfs: 0.45 * (1 - 0.6 * T.slowplay), thick: 0.12, thin: 0.03, sdv: 0.01,
    draw: river ? 0 : 0.2 * (2 * T.drawAggression), air: 0.2 * (2 * (river ? T.riverBluff : T.bluffing)),
  };
  if (inp.canRaise) desc.push('Raise share of continuing hands by bucket: ' + BUCKETS.map((b) => `${BUCKET_LABELS[b]} ${pct(Math.min(0.9, raiseShare[b]))}`).join(', ') + '.');
  for (const b of BUCKETS) {
    const c = Math.max(inp.floor, Math.min(0.99, k * prop[b]));
    const r = inp.canRaise ? c * Math.min(0.9, raiseShare[b]) : 0;
    let call = c - r;
    const fold = 1 - c;
    let raise = r;
    if (inp.canRaise) {
      // keep every observed action above the floor (never hard-eliminate in auto models)
      if (inp.observed === 'raise' && raise < inp.floor) { raise = inp.floor; call = Math.max(0, c - raise); }
      if (inp.observed === 'call' && call < inp.floor) { call = inp.floor; raise = Math.max(0, c - call); }
    }
    const freqs: Partial<Record<PostflopKind, number>> = inp.canRaise ? { fold, call, raise } : { fold, call: c };
    const s = Object.values(freqs).reduce((x, y) => x + (y ?? 0), 0);
    for (const kk of Object.keys(freqs) as PostflopKind[]) freqs[kk] = freqs[kk]! / s;
    rules.push({ id: `auto-${b}`, target: { kind: 'bucket', bucket: b }, freqs, note: `continue propensity ${prop[b].toFixed(2)}` });
  }
  const def: Partial<Record<PostflopKind, number>> = inp.canRaise ? { fold: 0.5, call: 0.45, raise: 0.05 } : { fold: 0.5, call: 0.5 };
  return { source: 'auto', actions, observed: inp.observed, rules, defaultFreqs: def, description: desc };
}

/** Build an editable user model by copying another model. */
export function toUserModel(m: ActionModel): ActionModel {
  return { ...structuredClone(m), source: 'user', description: ['User-edited model (copied from ' + m.source + ' model).'] };
}
