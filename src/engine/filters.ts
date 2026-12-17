/**
 * Advanced range filters.
 *
 * A filter is a boolean expression tree (AND / OR / NOT over predicates).
 * Evaluating a filter returns a 0/1 match mask; it NEVER changes weights.
 * Turning a filter into a permanent range change goes through
 * `filterToEdit`, which the UI only calls after an explicit "Commit" and
 * which is recorded as an event in the hand history.
 */
import { rankOf, suitOf } from './cards';
import { COMBO_CLASS, COMBO_HI, COMBO_LO, NUM_COMBOS, classKind, classRanks } from './combos';
import { BucketAssignment, Bucket, BlockerTag } from './buckets';
import { MadeTag, DrawTag } from './handinfo';
import { parseRange } from './parser';

export type CmpOp = '>=' | '<=';
export type Predicate =
  | { p: 'pair' } | { p: 'suited' } | { p: 'offsuit' } | { p: 'broadway' } | { p: 'suitedConnector' }
  | { p: 'suitedGapper' } | { p: 'suitedAce' }
  | { p: 'made'; tag: MadeTag } | { p: 'draw'; tag: DrawTag }
  | { p: 'anyFlushDraw' } | { p: 'anyStraightDraw' } | { p: 'anyBackdoor' } | { p: 'missedDraw' }
  | { p: 'nut' } | { p: 'nonNut' } | { p: 'bluffCatcher' }
  | { p: 'bucket'; bucket: Bucket } | { p: 'blocker'; tag: BlockerTag }
  | { p: 'containsCard'; card: number } | { p: 'containsSuit'; suit: number } | { p: 'containsRank'; rank: number }
  | { p: 'weight'; op: CmpOp; value: number } | { p: 'equity'; op: CmpOp; value: number }
  | { p: 'actionFreq'; op: CmpOp; value: number } | { p: 'notation'; text: string };

export type FilterExpr =
  | { op: 'and' | 'or'; children: FilterExpr[] }
  | { op: 'not'; child: FilterExpr }
  | { op: 'pred'; pred: Predicate };

export interface FilterContext {
  weights: Float64Array;
  mask: Uint8Array | null;
  assignments: (BucketAssignment | null)[] | null;
  /** assignments on the previous street's board (for missed draws) */
  prevAssignments?: (BucketAssignment | null)[] | null;
  equity?: Float64Array | null;
  lastActionFactor?: Float64Array | null;
}

export class FilterError extends Error {}

const cmp = (x: number, op: CmpOp, v: number) => (op === '>=' ? x >= v - 1e-12 : x <= v + 1e-12);

function predMask(pred: Predicate, ctx: FilterContext): Uint8Array {
  const out = new Uint8Array(NUM_COMBOS);
  if (pred.p === 'notation') {
    const w = parseRange(pred.text);
    for (let i = 0; i < NUM_COMBOS; i++) out[i] = w[i] > 0 ? 1 : 0;
    return out;
  }
  for (let i = 0; i < NUM_COMBOS; i++) out[i] = test(pred, i, ctx) ? 1 : 0;
  return out;
}

function test(pred: Predicate, i: number, ctx: FilterContext): boolean {
  const cls = COMBO_CLASS[i];
  const kind = classKind(cls);
  const [hi, lo] = classRanks(cls);
  const a = ctx.assignments?.[i] ?? null;
  switch (pred.p) {
    case 'pair': return kind === 'pair';
    case 'suited': return kind === 'suited';
    case 'offsuit': return kind === 'offsuit';
    case 'broadway': return hi >= 8 && lo >= 8;
    case 'suitedConnector': return kind === 'suited' && (hi - lo === 1 || (hi === 12 && lo === 0));
    case 'suitedGapper': return kind === 'suited' && (hi - lo === 2 || (hi === 12 && lo === 1));
    case 'suitedAce': return kind === 'suited' && hi === 12;
    case 'made': return !!a && a.info.made.includes(pred.tag);
    case 'draw': return !!a && a.info.draws.includes(pred.tag);
    case 'anyFlushDraw': return !!a && (a.info.draws.includes('flushDraw') || a.info.draws.includes('nutFlushDraw'));
    case 'anyStraightDraw': return !!a && ['oesd', 'gutshot', 'doubleGutshot'].some((d) => a.info.draws.includes(d as DrawTag));
    case 'anyBackdoor': return !!a && (a.info.draws.includes('backdoorFlushDraw') || a.info.draws.includes('backdoorStraightDraw'));
    case 'missedDraw': {
      const p = ctx.prevAssignments?.[i];
      if (!a || !p) return false;
      const hadDraw = p.info.strongOuts >= 4;
      return hadDraw && a.info.madeLevel <= 1 && a.info.category < 4;
    }
    case 'nut': return !!a && a.info.isNuts;
    case 'nonNut': return !!a && !a.info.isNuts;
    case 'bluffCatcher': return !!a && (a.bucket === 'sdv' || a.bucket === 'thin');
    case 'bucket': return !!a && a.bucket === pred.bucket;
    case 'blocker': return !!a && a.tags.includes(pred.tag);
    case 'containsCard': return COMBO_HI[i] === pred.card || COMBO_LO[i] === pred.card;
    case 'containsSuit': return suitOf(COMBO_HI[i]) === pred.suit || suitOf(COMBO_LO[i]) === pred.suit;
    case 'containsRank': return rankOf(COMBO_HI[i]) === pred.rank || rankOf(COMBO_LO[i]) === pred.rank;
    case 'weight': return cmp(ctx.weights[i], pred.op, pred.value);
    case 'equity': {
      const e = ctx.equity?.[i];
      return e !== undefined && !Number.isNaN(e) && cmp(e, pred.op, pred.value);
    }
    case 'actionFreq': {
      const f = ctx.lastActionFactor?.[i];
      return f !== undefined && cmp(f, pred.op, pred.value);
    }
    default: return false;
  }
}

export function evaluateFilter(expr: FilterExpr, ctx: FilterContext): Uint8Array {
  if (expr.op === 'pred') return predMask(expr.pred, ctx);
  if (expr.op === 'not') {
    const m = evaluateFilter(expr.child, ctx);
    for (let i = 0; i < NUM_COMBOS; i++) m[i] = m[i] ? 0 : 1;
    return m;
  }
  const out = new Uint8Array(NUM_COMBOS).fill(expr.op === 'and' ? 1 : 0);
  if (expr.children.length === 0) return out.fill(1);
  for (const ch of expr.children) {
    const m = evaluateFilter(ch, ctx);
    if (expr.op === 'and') for (let i = 0; i < NUM_COMBOS; i++) out[i] &= m[i];
    else for (let i = 0; i < NUM_COMBOS; i++) out[i] |= m[i];
  }
  return out;
}

/** True if the expression uses predicates that need a board. */
export function needsBoard(expr: FilterExpr): boolean {
  if (expr.op === 'pred') return ['made', 'draw', 'anyFlushDraw', 'anyStraightDraw', 'anyBackdoor', 'missedDraw', 'nut', 'nonNut', 'bluffCatcher', 'bucket', 'blocker'].includes(expr.pred.p);
  if (expr.op === 'not') return needsBoard(expr.child);
  return expr.children.some(needsBoard);
}

export type CommitMode = 'keepMatching' | 'removeMatching' | 'scaleMatching';

/** Build a per-combo multiplier for a destructive commit. */
export function filterToEdit(match: Uint8Array, mode: CommitMode, scale = 0.5): Float64Array {
  const f = new Float64Array(NUM_COMBOS);
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (mode === 'keepMatching') f[i] = match[i] ? 1 : 0;
    else if (mode === 'removeMatching') f[i] = match[i] ? 0 : 1;
    else f[i] = match[i] ? scale : 1;
  }
  return f;
}

export function describePredicate(p: Predicate): string {
  switch (p.p) {
    case 'made': return `made: ${p.tag}`;
    case 'draw': return `draw: ${p.tag}`;
    case 'bucket': return `bucket = ${p.bucket}`;
    case 'blocker': return `blocker: ${p.tag}`;
    case 'containsCard': return `contains card #${p.card}`;
    case 'containsSuit': return `contains suit ${'♣♦♥♠'[p.suit]}`;
    case 'containsRank': return `contains rank ${'23456789TJQKA'[p.rank]}`;
    case 'weight': case 'equity': case 'actionFreq': return `${p.p} ${p.op} ${p.value}`;
    case 'notation': return `in "${p.text}"`;
    default: return p.p;
  }
}

export function describeFilter(e: FilterExpr): string {
  if (e.op === 'pred') return describePredicate(e.pred);
  if (e.op === 'not') return `NOT (${describeFilter(e.child)})`;
  return e.children.map(describeFilter).join(` ${e.op.toUpperCase()} `) || '(everything)';
}
