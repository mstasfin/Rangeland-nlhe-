import { DRILL_PAR, DRILL_PARENTS, DRILL_LEAVES, CPFS_TIERS, THICK_TYPES } from '../engine/drillBuckets';
import { BUCKET_LONG, Bucket } from '../engine/buckets';
import { strengthName } from '../engine/strength';

/** bucket colour variables, in the same order as the drill's 6 parents */
export const PARENT_BG = ['cpfs', 'thick', 'thin', 'sdv', 'draw', 'air'];
const pVar = (p: number) => `var(--b-${PARENT_BG[p]})`;

/** colour of a highlight key (see drillMatches): the legend chip and the matrix use the same value */
export function hlColor(key: string): string {
  const [k, v] = key.split(':');
  const n = Number(v);
  if (k === 'e') return `var(--b-${v})`;
  if (k === 'p') return pVar(n);
  // every sub-bucket has its own colour (styles.css: --h-*), chosen to stay distinct from all others in both themes
  if (k === 't') return `var(--h-t${n})`;
  if (k === 'k') return `var(--h-k${n})`;
  if (k === 'l') return `var(--h-l${n})`;
  return 'var(--sel)';
}
export function hlName(key: string): string {
  const [k, v] = key.split(':');
  const n = Number(v);
  if (k === 'e') return `${BUCKET_LONG[v as Bucket]} (engine)`;
  if (k === 'z') return strengthName(key);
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

/** colour of a key within the current highlight: hand-strength filters (z:) take the next of 10 filter colours in the order they were switched on */
export function keyColor(key: string, keys: string[]): string {
  if (!key.startsWith('z:')) return hlColor(key);
  const n = keys.filter((k) => k.startsWith('z:')).indexOf(key);
  return `var(--z-${Math.max(0, n) % 10})`;
}
