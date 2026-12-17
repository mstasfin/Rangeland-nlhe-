/**
 * Flop study database primitives.
 *
 *  - 22,100 distinct flops (C(52,3))
 *  - 455 rank structures (multisets of 3 ranks from 13 = C(15,3))
 *  - 1,755 suit-isomorphic classes (flops equal up to a permutation of suits)
 *
 * Canonicalization: apply all 24 suit permutations, sort each image by card
 * value descending, and keep the lexicographically largest. The result is a
 * stable identifier such as "AsKs7h". The number of raw flops in each class
 * is its natural frequency weight.
 */
import { Card, RANK_CHARS, SUIT_CHARS, rankOf, suitOf, cardToString, parseCards } from './cards';
import { classifyBoard, BoardTexture } from './board';

const PERMS: number[][] = (() => {
  const out: number[][] = [];
  const rec = (cur: number[], left: number[]) => {
    if (!left.length) { out.push(cur); return; }
    left.forEach((x, i) => rec([...cur, x], [...left.slice(0, i), ...left.slice(i + 1)]));
  };
  rec([], [0, 1, 2, 3]);
  return out;
})();

export function allFlops(): Card[][] {
  const out: Card[][] = [];
  for (let a = 51; a >= 2; a--) for (let b = a - 1; b >= 1; b--) for (let c = b - 1; c >= 0; c--) out.push([a, b, c]);
  return out;
}

export function rankStructure(flop: readonly Card[]): string {
  return flop.map(rankOf).sort((x, y) => y - x).map((r) => RANK_CHARS[r]).join('');
}

export function canonicalFlop(flop: readonly Card[]): Card[] {
  let best: Card[] | null = null;
  for (const p of PERMS) {
    const img = flop.map((c) => rankOf(c) * 4 + p[suitOf(c)]).sort((x, y) => y - x);
    if (!best || img[0] > best[0] || (img[0] === best[0] && (img[1] > best[1] || (img[1] === best[1] && img[2] > best[2])))) best = img;
  }
  return best!;
}

export const flopId = (flop: readonly Card[]) => canonicalFlop(flop).map(cardToString).join('');

export interface FlopClass {
  id: string;
  cards: Card[];
  ranks: string;
  /** number of raw flops in this isomorphism class */
  weight: number;
  texture: BoardTexture;
}

let cache: FlopClass[] | null = null;
export function flopClasses(): FlopClass[] {
  if (cache) return cache;
  const map = new Map<string, FlopClass>();
  for (const f of allFlops()) {
    const can = canonicalFlop(f);
    const id = can.map(cardToString).join('');
    const hit = map.get(id);
    if (hit) hit.weight++;
    else map.set(id, { id, cards: can, ranks: rankStructure(can), weight: 1, texture: classifyBoard(can, { skipShift: true }) });
  }
  cache = [...map.values()].sort((a, b) => (a.ranks === b.ranks ? b.weight - a.weight : rankCmp(a.ranks, b.ranks)));
  return cache;
}

function rankCmp(a: string, b: string) {
  for (let i = 0; i < 3; i++) {
    const d = RANK_CHARS.indexOf(b[i]) - RANK_CHARS.indexOf(a[i]);
    if (d) return d;
  }
  return 0;
}

export function rankStructures(): string[] {
  return [...new Set(flopClasses().map((f) => f.ranks))];
}

/** Uniformly random flop (each of 22,100 equally likely), via the supplied RNG. */
export function randomFlop(rng: () => number = Math.random): Card[] {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 0; i < 3; i++) {
    const j = i + Math.floor(rng() * (52 - i));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck.slice(0, 3).sort((a, b) => b - a);
}

export function parseFlopId(text: string): Card[] {
  const cards = parseCards(text);
  if (cards.length !== 3) throw new Error('A flop has exactly three cards');
  return cards;
}

export const SUIT_LETTERS = SUIT_CHARS;
