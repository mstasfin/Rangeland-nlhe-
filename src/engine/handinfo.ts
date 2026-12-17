/**
 * Hand-strength and draw-detection engine.
 *
 * For a board (3–5 cards) we build a BoardContext once (≈1,081 evaluations)
 * and then describe any combo relative to that board: made-hand tags,
 * draws, exact improvement outs, nut status and raw strength percentile.
 */
import { Card, rankOf, suitOf, RANK_CHARS, SUIT_SYMBOLS, assertUniqueCards } from './cards';
import { COMBO_HI, COMBO_LO, NUM_COMBOS } from './combos';
import { evaluate, evaluateHand, categoryOf, HandCategory, STRAIGHT_HIGH } from './evaluator';

export type MadeTag =
  | 'straightFlush' | 'quads' | 'fullHouse' | 'flush' | 'straight' | 'set' | 'trips' | 'twoPair'
  | 'overpair' | 'topPair' | 'middlePair' | 'bottomPair' | 'underpair'
  | 'topKicker' | 'goodKicker' | 'weakKicker'
  | 'aceHigh' | 'kingHigh' | 'overcards' | 'noMadeHand' | 'playsBoard' | 'boardPaired' | 'nuts';

export type DrawTag =
  | 'nutFlushDraw' | 'flushDraw' | 'backdoorFlushDraw' | 'oesd' | 'gutshot' | 'doubleGutshot'
  | 'backdoorStraightDraw' | 'comboDraw' | 'pairPlusDraw';

export interface HandInfo {
  combo: number;
  score: number;
  category: HandCategory;
  made: MadeTag[];
  draws: DrawTag[];
  /** exact number of unseen cards that improve to a straight or better (flop/turn only) */
  strongOuts: number;
  /** label such as "Top pair, top kicker" */
  label: string;
  isNuts: boolean;
  /** fraction of all possible opponent combos (uniform) this combo beats, ties = ½ */
  rawStrength: number;
  /** pair rank level used by bucket logic: 0 none, 1 under/bottom, 2 middle, 3 top/overpair, 4 two pair+, 5 set/trips+ */
  madeLevel: number;
}

export interface BoardContext {
  board: Card[];
  street: 'flop' | 'turn' | 'river';
  dead: Uint8Array;            // board cards
  scores: Int32Array;          // score per combo (-1 if combo uses a board card)
  nutScore: number;
  boardScore: number;          // only for 5-card boards, else -1
  distinctRanksDesc: number[];
  sortedPossible: number[];    // possible combos sorted by score asc
  rawStrength: Float64Array;   // percentile vs uniform possible combos (ignoring card removal between hands)
}

const ctxCache = new Map<string, BoardContext>();

export function boardContext(board: readonly Card[]): BoardContext {
  if (board.length < 3 || board.length > 5) throw new Error('Board must have 3–5 cards');
  assertUniqueCards(board);
  const key = board.join(',');
  const hit = ctxCache.get(key);
  if (hit) return hit;
  const dead = new Uint8Array(52);
  for (const c of board) dead[c] = 1;
  const scores = new Int32Array(NUM_COMBOS).fill(-1);
  let nut = -1;
  const possible: number[] = [];
  for (let i = 0; i < NUM_COMBOS; i++) {
    const a = COMBO_HI[i], b = COMBO_LO[i];
    if (dead[a] || dead[b]) continue;
    const s = evaluateHand(a, b, board);
    scores[i] = s;
    if (s > nut) nut = s;
    possible.push(i);
  }
  possible.sort((x, y) => scores[x] - scores[y]);
  // percentile with ties counted as half
  const rawStrength = new Float64Array(NUM_COMBOS);
  const n = possible.length;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j < n && scores[possible[j]] === scores[possible[i]]) j++;
    const pct = (i + (j - i - 1) / 2) / Math.max(1, n - 1);
    for (let k = i; k < j; k++) rawStrength[possible[k]] = pct;
    i = j;
  }
  const ranks = [...new Set(board.map(rankOf))].sort((a, b) => b - a);
  const ctx: BoardContext = {
    board: [...board],
    street: board.length === 3 ? 'flop' : board.length === 4 ? 'turn' : 'river',
    dead,
    scores,
    nutScore: nut,
    boardScore: board.length === 5 ? evaluate(board as Card[], 5) : -1,
    distinctRanksDesc: ranks,
    sortedPossible: possible,
    rawStrength,
  };
  if (ctxCache.size > 64) ctxCache.clear();
  ctxCache.set(key, ctx);
  return ctx;
}

/** Extended 14-bit rank mask: bit r+1 for rank r, bit 0 duplicates the ace (wheel). */
export function extMask(ranks: Iterable<number>): number {
  let m = 0;
  for (const r of ranks) {
    m |= 1 << (r + 1);
    if (r === 12) m |= 1;
  }
  return m;
}
export function hasWindow(ext: number): boolean {
  for (let s = 0; s <= 9; s++) if (((ext >> s) & 31) === 31) return true;
  return false;
}

export function describeCombo(ctx: BoardContext, combo: number): HandInfo {
  const a = COMBO_HI[combo], b = COMBO_LO[combo];
  if (ctx.dead[a] || ctx.dead[b]) throw new Error('Combo conflicts with the board');
  const board = ctx.board;
  const score = ctx.scores[combo];
  const cat = categoryOf(score);
  const made: MadeTag[] = [];
  const draws: DrawTag[] = [];
  const ra = rankOf(a), rb = rankOf(b);
  const hi = Math.max(ra, rb), lo = Math.min(ra, rb);
  const boardRanks = board.map(rankOf);
  const bCount = new Map<number, number>();
  for (const r of boardRanks) bCount.set(r, (bCount.get(r) ?? 0) + 1);
  const top = ctx.distinctRanksDesc[0];
  const bottom = ctx.distinctRanksDesc[ctx.distinctRanksDesc.length - 1];
  const boardPaired = [...bCount.values()].some((x) => x >= 2);
  if (boardPaired) made.push('boardPaired');
  const playsBoard = ctx.boardScore >= 0 && score === ctx.boardScore;
  let madeLevel = 0;
  let label = '';

  const pairPosition = (r: number): 'top' | 'middle' | 'bottom' => {
    const idx = ctx.distinctRanksDesc.indexOf(r);
    if (idx === 0) return 'top';
    if (idx === ctx.distinctRanksDesc.length - 1) return 'bottom';
    return 'middle';
  };
  const kickerTag = (pairRank: number, kicker: number): MadeTag => {
    let best = 12;
    while (best === pairRank || (bCount.get(best) ?? 0) > 0) best--;
    if (kicker >= best) return 'topKicker';
    if (kicker >= 8) return 'goodKicker';
    return 'weakKicker';
  };

  if (playsBoard) {
    made.push('playsBoard');
    label = 'Plays the board';
  } else if (cat >= HandCategory.Straight) {
    const map: Record<number, MadeTag> = {
      [HandCategory.StraightFlush]: 'straightFlush', [HandCategory.Quads]: 'quads',
      [HandCategory.FullHouse]: 'fullHouse', [HandCategory.Flush]: 'flush', [HandCategory.Straight]: 'straight',
    };
    made.push(map[cat]);
    madeLevel = 6;
    label = { straightFlush: 'Straight flush', quads: 'Quads', fullHouse: 'Full house', flush: 'Flush', straight: 'Straight' }[map[cat] as 'flush'];
    if (cat === HandCategory.Flush) label = flushLabel(ctx, a, b);
  }
  if (!playsBoard && cat < HandCategory.Straight) {
    const aOn = bCount.get(ra) ?? 0, bOn = bCount.get(rb) ?? 0;
    if (ra === rb) {
      if (aOn === 1) { made.push('set'); madeLevel = 5; label = `Set of ${plural(ra)}`; }
      else if (aOn >= 2) { made.push('fullHouse'); madeLevel = 6; label = 'Full house'; }
      else if (ra > top) { made.push('overpair'); madeLevel = 3; label = `Overpair (${RANK_CHARS[ra]}${RANK_CHARS[ra]})`; }
      else if (ra < bottom) { made.push('underpair'); madeLevel = 1; label = `Underpair (${RANK_CHARS[ra]}${RANK_CHARS[ra]})`; }
      else { made.push('middlePair'); madeLevel = 2; label = `Pocket pair below top card (${RANK_CHARS[ra]}${RANK_CHARS[ra]})`; }
    } else if (aOn > 0 && bOn > 0) {
      if (aOn >= 2 || bOn >= 2) { made.push('fullHouse'); madeLevel = 6; label = 'Full house'; }
      else { made.push('twoPair'); madeLevel = 4; label = `Two pair (${RANK_CHARS[hi]}${RANK_CHARS[lo]})`; }
    } else if (aOn > 0 || bOn > 0) {
      const pr = aOn > 0 ? ra : rb, kick = aOn > 0 ? rb : ra;
      const n = bCount.get(pr)!;
      if (n >= 2) { made.push('trips'); madeLevel = 5; label = `Trips (${plural(pr)}), ${RANK_CHARS[kick]} kicker`; }
      else {
        const pos = pairPosition(pr);
        const tag: MadeTag = pos === 'top' ? 'topPair' : pos === 'middle' ? 'middlePair' : 'bottomPair';
        made.push(tag);
        madeLevel = pos === 'top' ? 3 : pos === 'middle' ? 2 : 1;
        if (pos === 'top') {
          const kt = kickerTag(pr, kick);
          made.push(kt);
          label = `Top pair, ${kt === 'topKicker' ? 'top' : kt === 'goodKicker' ? 'good' : 'weak'} kicker`;
        } else label = pos === 'middle' ? 'Middle pair' : 'Bottom pair';
      }
    }
    if (madeLevel === 0) {
      if (hi > top && lo > top) made.push('overcards');
      if (hi === 12 && top !== 12) { made.push('aceHigh'); label = label || 'Ace high'; }
      else if (hi === 11 && top < 11) { made.push('kingHigh'); label = label || 'King high'; }
      if (cat === HandCategory.Trips) label = 'Board trips (kicker only)';
      else if (cat === HandCategory.TwoPair) label = label || 'Board two pair (kicker only)';
      else if (boardPaired && cat === HandCategory.OnePair) label = label || 'Board pair only';
      if (!label) label = made.includes('overcards') ? 'Two overcards' : 'No made hand';
      made.push('noMadeHand');
      if (made.includes('overcards') && label === 'Ace high') label = 'Ace high (two overcards)';
    }
  }

  // ---- draws (flop & turn) ----
  let strongOuts = 0;
  if (board.length < 5) {
    const all = [a, b, ...board];
    const suitTot = [0, 0, 0, 0];
    for (const c of all) suitTot[suitOf(c)]++;
    const heroSuits = [suitOf(a), suitOf(b)];
    const hasFlushNow = cat >= HandCategory.Flush && cat !== HandCategory.FullHouse && cat !== HandCategory.Quads;
    for (let s = 0; s < 4; s++) {
      const heroHas = heroSuits.filter((x) => x === s).length;
      if (!heroHas) continue;
      if (suitTot[s] === 4 && !hasFlushNow) {
        draws.push(holdsNutCard(ctx, a, b, s) ? 'nutFlushDraw' : 'flushDraw');
      } else if (suitTot[s] === 3 && board.length === 3 && !draws.includes('backdoorFlushDraw')) {
        draws.push('backdoorFlushDraw');
      }
    }
    // straight draws
    if (cat < HandCategory.Straight) {
      const heroExt = extMask([...boardRanks, ra, rb]);
      const boardExt = extMask(boardRanks);
      const outRanks: number[] = [];
      for (let r = 0; r < 13; r++) {
        const add = extMask([r]);
        if (hasWindow(heroExt | add) && !hasWindow(boardExt | add)) outRanks.push(r);
      }
      if (outRanks.length >= 2) {
        // OESD: four consecutive ranks with both ends open
        // positions in the extended mask (ace may sit at 0 or 13)
        const pos = new Set<number>();
        for (const r of outRanks) {
          pos.add(r + 1);
          if (r === 12) pos.add(0);
        }
        let oesd = false;
        for (const p of pos) {
          if (pos.has(p + 5) && ((heroExt >> (p + 1)) & 15) === 15) oesd = true;
        }
        draws.push(oesd ? 'oesd' : 'doubleGutshot');
      } else if (outRanks.length === 1) draws.push('gutshot');
      else if (board.length === 3) {
        // backdoor straight: some 5-window has 3 ranks incl. a hole rank, needing two more
        for (let s = 0; s <= 9; s++) {
          const w = (heroExt >> s) & 31;
          if (BITCOUNT5(w) === 3) {
            const holeIn = [ra, rb].some((r) => {
              const bit = r + 1;
              return (bit >= s && bit < s + 5) || (r === 12 && s === 0);
            });
            if (holeIn) { draws.push('backdoorStraightDraw'); break; }
          }
        }
      }
    }
    // exact outs to straight or better
    const used = new Uint8Array(52);
    for (const c of all) used[c] = 1;
    const tmp = [...board];
    for (let c = 0; c < 52; c++) {
      if (used[c]) continue;
      tmp.push(c);
      const ns = evaluateHand(a, b, tmp);
      const nc = categoryOf(ns);
      if (nc >= HandCategory.Straight && nc > cat) {
        const boardOnly = tmp.length === 5 ? evaluate(tmp, 5) : -1;
        if (ns > boardOnly) strongOuts++;
      }
      tmp.pop();
    }
    const fd = draws.includes('flushDraw') || draws.includes('nutFlushDraw');
    const sd = draws.includes('oesd') || draws.includes('gutshot') || draws.includes('doubleGutshot');
    if (fd && sd) draws.push('comboDraw');
    if ((fd || draws.includes('oesd') || draws.includes('doubleGutshot')) && madeLevel >= 1 && madeLevel <= 4) draws.push('pairPlusDraw');
  }
  const isNuts = score === ctx.nutScore;
  if (isNuts) made.push('nuts');
  return {
    combo, score, category: cat, made, draws, strongOuts, label, isNuts,
    rawStrength: ctx.rawStrength[combo], madeLevel,
  };
}

function BITCOUNT5(x: number) {
  let n = 0;
  for (let i = 0; i < 5; i++) if (x & (1 << i)) n++;
  return n;
}

function plural(r: number): string {
  const names = ['Deuces', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];
  return names[r];
}

/** Does the hero hold the highest card of suit s not already on the board? */
function holdsNutCard(ctx: BoardContext, a: Card, b: Card, s: number): boolean {
  for (let r = 12; r >= 0; r--) {
    const c = r * 4 + s;
    if (ctx.dead[c]) continue;
    return c === a || c === b;
  }
  return false;
}

function flushLabel(ctx: BoardContext, a: Card, b: Card): string {
  const suits = [0, 0, 0, 0];
  for (const c of ctx.board) suits[suitOf(c)]++;
  const s = suits.findIndex((x) => x >= 3);
  if (s < 0) return 'Flush';
  const heroTop = Math.max(...[a, b].filter((c) => suitOf(c) === s).map(rankOf));
  let higherMissing = 0;
  for (let r = 12; r > heroTop; r--) if (!ctx.dead[r * 4 + s]) higherMissing++;
  if (higherMissing === 0) return `Nut flush (${SUIT_SYMBOLS[s]})`;
  return `${RANK_CHARS[heroTop]}-high flush (${higherMissing} higher ${SUIT_SYMBOLS[s]} card${higherMissing > 1 ? 's' : ''} unseen)`;
}

export const MADE_TAG_LABELS: Record<MadeTag, string> = {
  straightFlush: 'Straight flush', quads: 'Quads', fullHouse: 'Full house', flush: 'Flush', straight: 'Straight',
  set: 'Set', trips: 'Trips', twoPair: 'Two pair', overpair: 'Overpair', topPair: 'Top pair', middlePair: 'Middle pair',
  bottomPair: 'Bottom pair', underpair: 'Underpair', topKicker: 'Top kicker', goodKicker: 'Good kicker',
  weakKicker: 'Weak kicker', aceHigh: 'Ace high', kingHigh: 'King high', overcards: 'Overcards',
  noMadeHand: 'No made hand', playsBoard: 'Plays board', boardPaired: 'Board paired', nuts: 'Current nuts',
};
export const DRAW_TAG_LABELS: Record<DrawTag, string> = {
  nutFlushDraw: 'Nut flush draw', flushDraw: 'Non-nut flush draw', backdoorFlushDraw: 'Backdoor flush draw',
  oesd: 'Open-ended straight draw', gutshot: 'Gutshot', doubleGutshot: 'Double gutshot',
  backdoorStraightDraw: 'Backdoor straight draw', comboDraw: 'Combo draw', pairPlusDraw: 'Pair + draw',
};

/** Convenience: describe every possible combo on a board. */
export function describeAll(board: readonly Card[]): (HandInfo | null)[] {
  const ctx = boardContext(board);
  const out: (HandInfo | null)[] = new Array(NUM_COMBOS).fill(null);
  for (const i of ctx.sortedPossible) out[i] = describeCombo(ctx, i);
  return out;
}

export { STRAIGHT_HIGH };
