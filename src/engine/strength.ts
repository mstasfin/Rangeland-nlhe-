/**
 * Hand-strength breakdown of a range on a board (flop, turn or river), in the
 * style of common range-analysis tools: every combo gets exactly ONE made-hand
 * category (they add up to 100%), plus any number of draw categories.
 * Pure rank/suit logic on top of the evaluator; no assumptions or frequencies.
 */
import { Card, rankOf, suitOf } from './cards';
import { COMBO_HI, COMBO_LO, NUM_COMBOS } from './combos';
import { HandCategory, categoryOf } from './evaluator';
import { boardContext, extMask, hasWindow } from './handinfo';

export const MADE_CATS = [
  { key: 'quads', label: 'Quads or better' },
  { key: 'fullHouse', label: 'Full house' },
  { key: 'flush', label: 'Flush' },
  { key: 'straight', label: 'Straight' },
  { key: 'set', label: 'Set' },
  { key: 'trips', label: 'Trips' },
  { key: 'twoPair', label: 'Two pair' },
  { key: 'overpair', label: 'Overpair' },
  { key: 'topPair', label: 'Top pair' },
  { key: 'ppBelowTop', label: 'Pocket pair below top pair' },
  { key: 'secondPair', label: '2nd pair' },
  { key: 'ppBelow2nd', label: 'Pocket pair below 2nd pair' },
  { key: 'thirdPair', label: '3rd pair' },
  { key: 'ppBelow3rd', label: 'Pocket pair below 3rd pair' },
  { key: 'weakPair', label: 'Weaker pair (4th pair or lower)' },
  { key: 'aceHigh', label: 'Ace high' },
  { key: 'noMade', label: 'No made hand' },
] as const;
export const DRAW_CATS = [
  { key: 'fd2', label: 'Flush draw (2 cards)', note: 'Both hole cards are of the suit; 4 to a flush' },
  { key: 'fd1', label: 'Flush draw (1 card)', note: 'One hole card of the suit; 4 to a flush' },
  { key: 'oesd2', label: 'OESD (2 cards)', note: 'Open-ended straight draw or double gutshot (8 straight outs), using both hole cards' },
  { key: 'oesd1', label: 'OESD (1 card)', note: 'Open-ended straight draw or double gutshot (8 straight outs), one hole card is enough' },
  { key: 'gut2', label: 'Gutshot (2 cards)', note: '4 straight outs, using both hole cards' },
  { key: 'gut1', label: 'Gutshot (1 card)', note: '4 straight outs, one hole card is enough' },
  { key: 'combo', label: 'Combo draw (FD + SD)', note: 'Any flush draw together with any straight draw' },
  { key: 'bdfd2', label: 'Backdoor FD (2 cards)', note: 'Backdoor flush draw, flop only: suited hole cards + one board card of the suit' },
  { key: 'bdfd1', label: 'Backdoor FD (1 card)', note: 'Backdoor flush draw, flop only: one hole card + two board cards of the suit' },
  { key: 'over', label: 'Two overcards', note: 'No pair, both hole cards above the top board card' },
] as const;
export type MadeKey = (typeof MADE_CATS)[number]['key'];
export type DrawKey = (typeof DRAW_CATS)[number]['key'];
const DRAW_BIT: Record<DrawKey, number> = Object.fromEntries(DRAW_CATS.map((d, i) => [d.key, 1 << i])) as Record<DrawKey, number>;

export interface StrengthData {
  /** index into MADE_CATS per combo (-1 = combo uses a board card) */
  made: Int8Array;
  /** bitmask of DRAW_CATS per combo */
  draws: Int32Array;
}

/** ranks that complete a straight with these ranks (and not with the board alone) */
function outRanks(board: number[], hole: number[]): number[] {
  const ext = extMask([...board, ...hole]);
  const bExt = extMask(board);
  const out: number[] = [];
  for (let r = 0; r < 13; r++) { const add = extMask([r]); if (hasWindow(ext | add) && !hasWindow(bExt | add)) out.push(r); }
  return out;
}

const cache = new Map<string, StrengthData>();
export function strengthAll(board: readonly Card[]): StrengthData | null {
  if (board.length < 3) return null;
  const key = board.join(',');
  const hit = cache.get(key);
  if (hit) return hit;
  const ctx = boardContext(board);
  const made = new Int8Array(NUM_COMBOS).fill(-1);
  const draws = new Int32Array(NUM_COMBOS);
  const bRanks = board.map(rankOf);
  const bCount = new Map<number, number>();
  for (const r of bRanks) bCount.set(r, (bCount.get(r) ?? 0) + 1);
  const distinct = [...bCount.keys()].sort((x, y) => y - x);
  const bSuits = [0, 0, 0, 0];
  for (const c of board) bSuits[suitOf(c)]++;
  const idx = (k: MadeKey) => MADE_CATS.findIndex((m) => m.key === k);
  const pairCat = (k: number): MadeKey => (['topPair', 'secondPair', 'thirdPair'] as MadeKey[])[k] ?? 'weakPair';
  const ppCat = (k: number): MadeKey => (['ppBelowTop', 'ppBelow2nd', 'ppBelow3rd'] as MadeKey[])[k] ?? 'weakPair';
  for (const i of ctx.sortedPossible) {
    const a = COMBO_HI[i], b = COMBO_LO[i];
    const cat = categoryOf(ctx.scores[i]);
    const ra = rankOf(a), rb = rankOf(b);
    const hi = Math.max(ra, rb), lo = Math.min(ra, rb);
    let m: MadeKey;
    if (cat >= HandCategory.Quads) m = 'quads';
    else if (cat === HandCategory.FullHouse) m = 'fullHouse';
    else if (cat === HandCategory.Flush) m = 'flush';
    else if (cat === HandCategory.Straight) m = 'straight';
    else if (ra === rb) {
      const on = bCount.get(ra) ?? 0;
      if (on >= 1) m = 'set';
      else if (ra > distinct[0]) m = 'overpair';
      else { let k = 0; while (k < distinct.length && distinct[k] > ra) k++; m = k >= distinct.length ? ppCat(distinct.length - 1) : ppCat(k - 1); }
    } else {
      const aOn = bCount.get(ra) ?? 0, bOn = bCount.get(rb) ?? 0;
      if (aOn > 0 && bOn > 0) m = 'twoPair';
      else if (aOn > 0 || bOn > 0) {
        const pr = aOn > 0 ? ra : rb;
        m = (bCount.get(pr) ?? 0) >= 2 ? 'trips' : pairCat(distinct.indexOf(pr));
      } else m = hi === 12 ? 'aceHigh' : 'noMade';
    }
    made[i] = idx(m);
    let d = 0;
    if (board.length < 5) {
      // flush draws
      const hs = [suitOf(a), suitOf(b)];
      let fd = false;
      if (cat < HandCategory.Flush || cat === HandCategory.Straight) for (let s = 0; s < 4; s++) {
        const h = hs.filter((x) => x === s).length;
        if (!h) continue;
        if (bSuits[s] + h === 4) { d |= DRAW_BIT[h === 2 ? 'fd2' : 'fd1']; fd = true; }
        else if (board.length === 3 && bSuits[s] + h === 3) d |= DRAW_BIT[h === 2 ? 'bdfd2' : 'bdfd1'];
      }
      // straight draws (only without a made straight or better)
      let sd = false;
      if (cat < HandCategory.Straight) {
        const both = outRanks(bRanks, [ra, rb]);
        if (both.length) {
          const single = Math.max(outRanks(bRanks, [ra]).length, outRanks(bRanks, [rb]).length);
          const oneCard = single >= both.length;
          d |= DRAW_BIT[both.length >= 2 ? (oneCard ? 'oesd1' : 'oesd2') : (oneCard ? 'gut1' : 'gut2')];
          sd = true;
        }
      }
      if (fd && sd) d |= DRAW_BIT.combo;
    }
    if ((m === 'aceHigh' || m === 'noMade') && lo > distinct[0]) d |= DRAW_BIT.over;
    draws[i] = d;
  }
  const out = { made, draws };
  if (cache.size > 30) cache.clear();
  cache.set(key, out);
  return out;
}

/** does combo i match a strength key ("z:m:<made index>" or "z:d:<draw index>")? */
export function strengthMatches(s: StrengthData | null, i: number, key: string): boolean {
  if (!s) return false;
  const [, t, v] = key.split(':');
  const n = Number(v);
  if (t === 'm') return s.made[i] === n;
  if (t === 'd') return (s.draws[i] & (1 << n)) !== 0;
  return false;
}
export function strengthName(key: string): string {
  const [, t, v] = key.split(':');
  return t === 'm' ? MADE_CATS[Number(v)]?.label ?? key : DRAW_CATS[Number(v)]?.label ?? key;
}
