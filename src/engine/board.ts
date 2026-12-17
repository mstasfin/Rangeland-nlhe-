/**
 * Board classification engine (flop texture + turn/river card classes).
 *
 * These are descriptive labels derived only from the board. Range and nut
 * advantage are computed separately from actual player ranges (see analysis.ts).
 */
import { Card, rankOf, suitOf, RANK_CHARS, assertUniqueCards } from './cards';
import { STRAIGHT_HIGH } from './evaluator';

export interface BoardTexture {
  cards: Card[];
  highRank: number;
  highCardLabel: string;
  paired: boolean;
  trips: boolean;
  quads: boolean;
  suitPattern: 'rainbow' | 'two-tone' | 'monotone' | 'three-flush' | 'four-flush' | 'five-flush' | 'two-tone-double' | 'mixed';
  flushPossible: boolean;
  flushDrawPossible: boolean;
  /** number of distinct 2-rank holdings that make a straight now */
  straightCombosRanks: number;
  straightPossible: boolean;
  connectedness: 'connected' | 'semi-connected' | 'disconnected';
  broadwayCount: number;
  lowCount: number;
  dynamic: 'static' | 'semi-dynamic' | 'dynamic';
  /** number of ranks above the highest board card */
  overcardRanks: number;
  /** fraction of unseen next cards that complete a straight/flush or pair the board (flop/turn) */
  equityShiftRisk: number;
  tags: string[];
}

function rankMaskOf(cards: readonly Card[]): number {
  let m = 0;
  for (const c of cards) m |= 1 << rankOf(c);
  return m;
}

/** Count rank pairs (a ≤ b) such that holding ranks a,b produces a straight with the board. */
export function straightRankHoldings(board: readonly Card[]): { pairs: [number, number][]; oneCard: number[] } {
  const bm = rankMaskOf(board);
  const pairs: [number, number][] = [];
  const oneCard: number[] = [];
  if (STRAIGHT_HIGH[bm]) return { pairs, oneCard }; // board itself is a straight
  for (let a = 0; a < 13; a++) {
    if (STRAIGHT_HIGH[bm | (1 << a)]) oneCard.push(a);
    for (let b = a; b < 13; b++) {
      if (STRAIGHT_HIGH[bm | (1 << a) | (1 << b)]) pairs.push([a, b]);
    }
  }
  return { pairs, oneCard };
}

export function classifyBoard(board: readonly Card[], opts: { skipShift?: boolean } = {}): BoardTexture {
  if (board.length < 3 || board.length > 5) throw new Error('Board must have 3–5 cards');
  assertUniqueCards(board);
  const ranks = board.map(rankOf);
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const maxCount = Math.max(...counts.values());
  const suitCounts = [0, 0, 0, 0];
  for (const c of board) suitCounts[suitOf(c)]++;
  const maxSuit = Math.max(...suitCounts);
  const n = board.length;
  let suitPattern: BoardTexture['suitPattern'];
  if (n === 3) suitPattern = maxSuit === 3 ? 'monotone' : maxSuit === 2 ? 'two-tone' : 'rainbow';
  else if (maxSuit >= 5) suitPattern = 'five-flush';
  else if (maxSuit === 4) suitPattern = 'four-flush';
  else if (maxSuit === 3) suitPattern = 'three-flush';
  else if (suitCounts.filter((x) => x === 2).length === 2) suitPattern = 'two-tone-double';
  else if (maxSuit === 2) suitPattern = 'two-tone';
  else suitPattern = n === 4 ? 'rainbow' : 'mixed';

  const highRank = Math.max(...ranks);
  const distinct = [...counts.keys()].sort((a, b) => a - b);
  const { pairs } = straightRankHoldings(board);
  // connectedness: smallest window containing 3 distinct ranks (ace can be low)
  const ext = distinct.flatMap((r) => (r === 12 ? [r, -1] : [r])).sort((a, b) => a - b);
  let minSpan = 99;
  for (let i = 0; i + 2 < ext.length; i++) minSpan = Math.min(minSpan, ext[i + 2] - ext[i]);
  const connectedness = minSpan <= 3 ? 'connected' : minSpan <= 4 ? 'semi-connected' : 'disconnected';
  const broadwayCount = ranks.filter((r) => r >= 8).length;
  const lowCount = ranks.filter((r) => r <= 6).length;
  const flushDrawPossible = n < 5 && suitCounts.some((x) => x === 2) && maxSuit < 3;
  const flushPossible = maxSuit >= 3;

  // equity shift risk: next-card completions
  let shift = 0, unseen = 0;
  if (n < 5 && !opts.skipShift) {
    const used = new Set(board);
    for (let c = 0; c < 52; c++) {
      if (used.has(c)) continue;
      unseen++;
      const cls = classifyRunoutCard(board, c);
      if (cls.tags.some((t) => t === 'flush-completing' || t === 'straight-completing' || t === 'board-pairing')) shift++;
    }
  }
  const equityShiftRisk = unseen ? shift / unseen : 0;
  let dynScore = 0;
  if (connectedness === 'connected') dynScore += 2;
  else if (connectedness === 'semi-connected') dynScore += 1;
  if (suitPattern === 'two-tone' || suitPattern === 'two-tone-double') dynScore += 1;
  if (suitPattern === 'monotone' || suitPattern === 'three-flush') dynScore += 1;
  if (maxCount >= 2) dynScore -= 1;
  if (highRank === 12 && connectedness === 'disconnected') dynScore -= 1;
  const dynamic = dynScore >= 2 ? 'dynamic' : dynScore >= 1 ? 'semi-dynamic' : 'static';

  const tags: string[] = [];
  tags.push(`${RANK_CHARS[highRank]}-high`);
  if (maxCount === 2) tags.push(counts.size === n - 2 ? 'double-paired' : 'paired');
  if (maxCount === 3) tags.push('trips on board');
  if (maxCount === 4) tags.push('quads on board');
  if (maxCount === 1) tags.push('unpaired');
  tags.push(suitPattern);
  tags.push(connectedness);
  if (pairs.length > 0) tags.push('straight possible');
  if (broadwayCount >= 2) tags.push('broadway-heavy');
  if (lowCount >= 2) tags.push('low-card heavy');
  tags.push(dynamic);

  return {
    cards: [...board], highRank, highCardLabel: RANK_CHARS[highRank], paired: maxCount >= 2, trips: maxCount >= 3,
    quads: maxCount >= 4, suitPattern, flushPossible, flushDrawPossible, straightCombosRanks: pairs.length,
    straightPossible: pairs.length > 0, connectedness, broadwayCount, lowCount, dynamic,
    overcardRanks: 12 - highRank, equityShiftRisk, tags,
  };
}

export type RunoutTag =
  | 'blank' | 'overcard' | 'undercard' | 'board-pairing' | 'straight-completing' | 'flush-completing'
  | 'flush-draw-creating' | 'straight-draw-creating' | 'four-to-straight' | 'four-flush' | 'ace' | 'broadway';

export interface RunoutClass { card: Card; tags: RunoutTag[]; notes: string[] }

/** Classify a turn or river card relative to the previous board. Cards may get several tags. */
export function classifyRunoutCard(prev: readonly Card[], card: Card): RunoutClass {
  assertUniqueCards([...prev, card]);
  const tags: RunoutTag[] = [];
  const notes: string[] = [];
  const r = rankOf(card), s = suitOf(card);
  const prevRanks = prev.map(rankOf);
  if (r > Math.max(...prevRanks)) { tags.push('overcard'); notes.push(`${RANK_CHARS[r]} is higher than every previous board card.`); }
  if (r < Math.min(...prevRanks)) tags.push('undercard');
  if (prevRanks.includes(r)) { tags.push('board-pairing'); notes.push('Pairs the board: full houses / trips become possible.'); }
  const next = [...prev, card];
  const before = new Set(straightRankHoldings(prev).pairs.map(([a, b]) => a * 13 + b));
  const after = straightRankHoldings(next).pairs;
  const newStraights = after.filter(([a, b]) => !before.has(a * 13 + b));
  if (newStraights.length > 0) {
    tags.push('straight-completing');
    notes.push(`New straight holdings: ${newStraights.slice(0, 6).map(([a, b]) => RANK_CHARS[b] + RANK_CHARS[a]).join(', ')}${newStraights.length > 6 ? '…' : ''}`);
  }
  if (straightRankHoldings(next).oneCard.length > 0 && straightRankHoldings(prev).oneCard.length === 0) tags.push('four-to-straight');
  const prevSuit = prev.filter((c) => suitOf(c) === s).length;
  if (prevSuit === 2) { tags.push('flush-completing'); notes.push('Third card of the suit: two-card flushes are now possible.'); }
  if (prevSuit === 3) { tags.push('four-flush'); notes.push('Fourth card of the suit: one-card flushes are now possible.'); }
  if (next.length <= 4) {
    if (prevSuit === 1) tags.push('flush-draw-creating');
    // straight draws: holdings that now have 4 to a straight but did not before
    const bmPrev = rankMaskOf(prev), bmNext = rankMaskOf(next);
    const drawCount = (bm: number) => {
      let k = 0;
      for (let a = 0; a < 13; a++) for (let b = a; b < 13; b++) {
        const m = bm | (1 << a) | (1 << b);
        if (STRAIGHT_HIGH[m]) continue;
        let outs = 0;
        for (let x = 0; x < 13; x++) if (STRAIGHT_HIGH[m | (1 << x)]) outs++;
        if (outs >= 2) k++;
      }
      return k;
    };
    if (drawCount(bmNext) >= drawCount(bmPrev) + 4) tags.push('straight-draw-creating');
  }
  if (r === 12) tags.push('ace');
  if (r >= 8) tags.push('broadway');
  const changing: RunoutTag[] = ['overcard', 'board-pairing', 'straight-completing', 'flush-completing', 'four-flush', 'flush-draw-creating', 'straight-draw-creating', 'four-to-straight'];
  if (!tags.some((t) => changing.includes(t))) { tags.unshift('blank'); notes.push('Changes little about which made hands are possible.'); }
  return { card, tags, notes };
}
