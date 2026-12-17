/**
 * Poker hand evaluator for 5, 6 or 7 cards.
 *
 * Returns an integer score; a higher score is a better hand and equal scores
 * tie. Encoding: category << 20 | r1 << 16 | r2 << 12 | r3 << 8 | r4 << 4 | r5
 * where r1..r5 are the ranks (0..12) that break ties in order.
 *
 * Validated in tests against known category counts over all 2,598,960 five-card hands.
 */
import { Card } from './cards';

export enum HandCategory {
  HighCard = 0,
  OnePair = 1,
  TwoPair = 2,
  Trips = 3,
  Straight = 4,
  Flush = 5,
  FullHouse = 6,
  Quads = 7,
  StraightFlush = 8,
}

export const CATEGORY_NAMES = [
  'High card', 'One pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush',
];

export const categoryOf = (score: number): HandCategory => score >> 20;

/** STRAIGHT_HIGH[mask] = high rank + 1 of best straight in a 13-bit rank mask, or 0. */
const STRAIGHT_HIGH = new Uint8Array(8192);
/** TOP5[mask] = top-5 ranks packed (r1<<16|…|r5) for flush/high-card ranking. */
const BITCOUNT = new Uint8Array(8192);
(() => {
  for (let m = 0; m < 8192; m++) {
    let n = 0;
    for (let r = 0; r < 13; r++) if (m & (1 << r)) n++;
    BITCOUNT[m] = n;
    let best = 0;
    for (let hi = 12; hi >= 4; hi--) {
      const need = 0b11111 << (hi - 4);
      if ((m & need) === need) { best = hi + 1; break; }
    }
    // wheel: A,2,3,4,5 -> high card 5 (rank 3)
    if (!best && (m & 0b1000000001111) === 0b1000000001111) best = 3 + 1;
    STRAIGHT_HIGH[m] = best;
  }
})();

function topN(mask: number, n: number): number {
  let out = 0, got = 0;
  for (let r = 12; r >= 0 && got < n; r--) {
    if (mask & (1 << r)) {
      out = (out << 4) | r;
      got++;
    }
  }
  return out << (4 * (5 - got));
}

// scratch buffers (module-level; evaluator is synchronous and single-threaded per realm)
const counts = new Uint8Array(13);
const suitMask = new Uint16Array(4);
const suitCount = new Uint8Array(4);

/** Evaluate an array of 5–7 cards. */
export function evaluate(cards: ArrayLike<Card>, n: number = cards.length): number {
  counts.fill(0);
  suitMask[0] = suitMask[1] = suitMask[2] = suitMask[3] = 0;
  suitCount[0] = suitCount[1] = suitCount[2] = suitCount[3] = 0;
  let rankMask = 0;
  for (let i = 0; i < n; i++) {
    const c = cards[i];
    const r = c >> 2, s = c & 3;
    counts[r]++;
    suitMask[s] |= 1 << r;
    suitCount[s]++;
    rankMask |= 1 << r;
  }
  // flush / straight flush
  for (let s = 0; s < 4; s++) {
    if (suitCount[s] >= 5) {
      const sh = STRAIGHT_HIGH[suitMask[s]];
      if (sh) return (HandCategory.StraightFlush << 20) | ((sh - 1) << 16);
      return (HandCategory.Flush << 20) | topN(suitMask[s], 5);
    }
  }
  let quad = -1, trip1 = -1, trip2 = -1, pair1 = -1, pair2 = -1, pair3 = -1;
  for (let r = 12; r >= 0; r--) {
    const k = counts[r];
    if (k === 4) quad = r;
    else if (k === 3) { if (trip1 < 0) trip1 = r; else if (trip2 < 0) trip2 = r; }
    else if (k === 2) { if (pair1 < 0) pair1 = r; else if (pair2 < 0) pair2 = r; else if (pair3 < 0) pair3 = r; }
  }
  if (quad >= 0) {
    const kick = topN(rankMask & ~(1 << quad), 1) >> 16;
    return (HandCategory.Quads << 20) | (quad << 16) | (kick << 12);
  }
  if (trip1 >= 0 && (trip2 >= 0 || pair1 >= 0)) {
    const p = Math.max(trip2, pair1);
    return (HandCategory.FullHouse << 20) | (trip1 << 16) | (p << 12);
  }
  const sh = STRAIGHT_HIGH[rankMask];
  if (sh) return (HandCategory.Straight << 20) | ((sh - 1) << 16);
  if (trip1 >= 0) {
    const k = topN(rankMask & ~(1 << trip1), 2) >> 8;
    return (HandCategory.Trips << 20) | (trip1 << 16) | k;
  }
  if (pair1 >= 0 && pair2 >= 0) {
    const k = topN(rankMask & ~(1 << pair1) & ~(1 << pair2), 1) >> 16;
    void pair3;
    return (HandCategory.TwoPair << 20) | (pair1 << 16) | (pair2 << 12) | (k << 8);
  }
  if (pair1 >= 0) {
    const k = topN(rankMask & ~(1 << pair1), 3) >> 4;
    return (HandCategory.OnePair << 20) | (pair1 << 16) | k;
  }
  return (HandCategory.HighCard << 20) | topN(rankMask, 5);
}

const buf7 = new Uint8Array(7);
/** Evaluate two hole cards plus a board (3–5 cards). */
export function evaluateHand(c1: Card, c2: Card, board: ArrayLike<Card>): number {
  const n = board.length;
  buf7[0] = c1;
  buf7[1] = c2;
  for (let i = 0; i < n; i++) buf7[i + 2] = board[i];
  return evaluate(buf7, n + 2);
}

export function describeScore(score: number): string {
  return CATEGORY_NAMES[categoryOf(score)];
}

export { STRAIGHT_HIGH, BITCOUNT };
