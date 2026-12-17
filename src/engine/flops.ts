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

// ---------------------------------------------------------------------------
// Random dealing (flop, turn, river) with card removal
// ---------------------------------------------------------------------------

/**
 * How random flops are drawn:
 *  - 'deal':  real deal odds; every one of the 22,100 flops (minus those that
 *             use a known card) is equally likely, so a class appears in
 *             proportion to its weight (24, 12, 6 or 4 raw flops).
 *  - 'class': each of the 1,755 suit-isomorphic classes is equally likely,
 *             then a uniformly random suit assignment of that class.
 */
export type FlopDrawMode = 'deal' | 'class';

/** n distinct cards, uniformly at random from the 52-card deck minus `exclude`. */
export function randomCards(n: number, exclude: readonly Card[] = [], rng: () => number = Math.random): Card[] {
  const ex = new Set(exclude);
  const deck: Card[] = [];
  for (let c = 0; c < 52; c++) if (!ex.has(c)) deck.push(c);
  if (deck.length < n) throw new Error(`Only ${deck.length} cards left in the deck; cannot deal ${n}`);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rng() * (deck.length - i));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck.slice(0, n);
}

const sortDesc = (cs: Card[]) => [...cs].sort((a, b) => b - a);

/** All distinct suit relabelings of a class (its raw flops), each sorted high to low. */
export function classImages(cls: FlopClass): Card[][] {
  const seen = new Map<string, Card[]>();
  for (const p of PERMS) {
    const img = sortDesc(cls.cards.map((c) => rankOf(c) * 4 + p[suitOf(c)]));
    seen.set(img.join(','), img);
  }
  return [...seen.values()];
}

let imageCache: Card[][][] | null = null;
function allImages(): Card[][][] {
  if (!imageCache) imageCache = flopClasses().map(classImages);
  return imageCache;
}

export interface FlopDrawOptions {
  exclude?: readonly Card[];
  mode?: FlopDrawMode;
  /** only classes for which this returns true (e.g. the Flop study filters) */
  filter?: (cls: FlopClass) => boolean;
  rng?: () => number;
}

/** Number of flops (and classes) a draw can produce, after card removal and the filter. */
export function flopDrawPool(opts: Omit<FlopDrawOptions, 'rng' | 'mode'> = {}): { flops: number; classes: number } {
  const ex = new Set(opts.exclude ?? []);
  const classes = flopClasses(), imgs = allImages();
  let flops = 0, n = 0;
  classes.forEach((cls, i) => {
    if (opts.filter && !opts.filter(cls)) return;
    const k = imgs[i].filter((f) => !f.some((c) => ex.has(c))).length;
    if (k) { flops += k; n++; }
  });
  return { flops, classes: n };
}

/** Draw a random flop (sorted high to low). Throws if no flop satisfies the constraints. */
export function drawFlop(opts: FlopDrawOptions = {}): Card[] {
  const rng = opts.rng ?? Math.random;
  const mode = opts.mode ?? 'deal';
  const exclude = opts.exclude ?? [];
  if (mode === 'deal' && !opts.filter) return sortDesc(randomCards(3, exclude, rng));
  if (mode === 'class' && !opts.filter && exclude.length === 0) {
    const imgs = allImages();
    const list = imgs[Math.floor(rng() * imgs.length)];
    return list[Math.floor(rng() * list.length)];
  }
  const ex = new Set(exclude);
  const classes = flopClasses(), imgs = allImages();
  const cand: Card[][][] = [];
  let total = 0;
  classes.forEach((cls, i) => {
    if (opts.filter && !opts.filter(cls)) return;
    const ok = imgs[i].filter((f) => !f.some((c) => ex.has(c)));
    if (ok.length) { cand.push(ok); total += ok.length; }
  });
  if (!cand.length) throw new Error('No flop matches these filters with the cards already used');
  let pickIdx: number;
  if (mode === 'class') pickIdx = Math.floor(rng() * cand.length);
  else {
    let r = Math.floor(rng() * total);
    pickIdx = 0;
    while (r >= cand[pickIdx].length) { r -= cand[pickIdx].length; pickIdx++; }
  }
  const list = cand[pickIdx];
  return list[Math.floor(rng() * list.length)];
}

/** One random card for the next street (turn or river): uniform over the cards left in the deck. */
export function drawNextCard(board: readonly Card[], exclude: readonly Card[] = [], rng: () => number = Math.random): Card {
  return randomCards(1, [...board, ...exclude], rng)[0];
}

/**
 * Complete a board to `target` cards (3, 4 or 5): a random flop if there is
 * none (using `mode`), then uniform turn/river cards.
 */
export function drawBoardTo(board: readonly Card[], target: 3 | 4 | 5, opts: FlopDrawOptions = {}): Card[] {
  if (board.length === 1 || board.length === 2) throw new Error('A board has 0, 3, 4 or 5 cards');
  let out = [...board];
  if (out.length === 0) out = drawFlop(opts);
  while (out.length < target) out.push(drawNextCard(out, opts.exclude ?? [], opts.rng));
  return out;
}
