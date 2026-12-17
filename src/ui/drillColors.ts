import { DRILL_PAR, DRILL_PARENTS, DRILL_LEAVES, CPFS_TIERS, THICK_TYPES } from '../engine/drillBuckets';
import { BUCKET_LONG, Bucket } from '../engine/buckets';

/** bucket colour variables, in the same order as the drill's 6 parents */
export const PARENT_BG = ['cpfs', 'thick', 'thin', 'sdv', 'draw', 'air'];
const shade = (base: string, i: number) => {
  const steps = ['', 'color-mix(in srgb, B 62%, #fff)', 'color-mix(in srgb, B 60%, #000)', 'color-mix(in srgb, B 38%, #fff)', 'color-mix(in srgb, B 38%, #000)', 'color-mix(in srgb, B 45%, #8a8a8a)'];
  return i === 0 ? base : steps[i % steps.length].replace('B', base);
};
const pVar = (p: number) => `var(--b-${PARENT_BG[p]})`;
/** position of a leaf among its parent's leaves */
const leafRank = (l: number) => DRILL_PAR.slice(0, l).filter((p) => p === DRILL_PAR[l]).length;

/** colour of a highlight key (see drillMatches): the legend chip and the matrix use the same value */
export function hlColor(key: string): string {
  const [k, v] = key.split(':');
  const n = Number(v);
  if (k === 'e') return `var(--b-${v})`;
  if (k === 'p') return pVar(n);
  if (k === 't') return shade(pVar(0), n);
  if (k === 'k') return shade(pVar(1), n);
  if (k === 'l') return shade(pVar(DRILL_PAR[n]), leafRank(n));
  return 'var(--sel)';
}
export function hlName(key: string): string {
  const [k, v] = key.split(':');
  const n = Number(v);
  if (k === 'e') return `${BUCKET_LONG[v as Bucket]} (engine)`;
  if (k === 'p') return `${DRILL_PARENTS[n]} (drill)`;
  if (k === 't') return `CPFS · ${CPFS_TIERS[n]}`;
  if (k === 'k') return `Thick · ${THICK_TYPES[n]}`;
  if (k === 'l') return `${DRILL_PARENTS[DRILL_PAR[n]]} · ${DRILL_LEAVES[n]}`;
  return key;
}
/** the sub-rows shown under each drill parent */
export function drillChildren(p: number): string[] {
  if (p === 0) return CPFS_TIERS.map((_, i) => `t:${i}`);
  if (p === 1) return THICK_TYPES.map((_, i) => `k:${i}`);
  return DRILL_PAR.map((x, l) => (x === p ? `l:${l}` : '')).filter(Boolean);
}
