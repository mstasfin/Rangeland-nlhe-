/**
 * Card engine.
 *
 * A card is an integer 0..51: card = rank * 4 + suit.
 *   rank: 0 = deuce … 12 = ace
 *   suit: 0 = clubs, 1 = diamonds, 2 = hearts, 3 = spades
 *
 * Integer cards keep the hot loops (evaluation, enumeration) allocation free.
 */

export type Card = number;

export const RANK_CHARS = '23456789TJQKA';
export const SUIT_CHARS = 'cdhs';
export const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'];
export const SUIT_NAMES = ['clubs', 'diamonds', 'hearts', 'spades'];
export const RANK_NAMES = ['deuce', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'jack', 'queen', 'king', 'ace'];

export const NUM_CARDS = 52;

export class CardError extends Error {}

export const rankOf = (c: Card): number => c >> 2;
export const suitOf = (c: Card): number => c & 3;
export const makeCard = (rank: number, suit: number): Card => rank * 4 + suit;

export function isValidCard(c: unknown): c is Card {
  return typeof c === 'number' && Number.isInteger(c) && c >= 0 && c < 52;
}

export function parseRank(ch: string): number {
  const r = RANK_CHARS.indexOf(ch.toUpperCase());
  if (r < 0) throw new CardError(`Invalid rank "${ch}"`);
  return r;
}

export function parseSuit(ch: string): number {
  const map: Record<string, number> = { c: 0, d: 1, h: 2, s: 3, '♣': 0, '♦': 1, '♥': 2, '♠': 3 };
  const s = map[ch.toLowerCase()];
  if (s === undefined) throw new CardError(`Invalid suit "${ch}"`);
  return s;
}

/** Parse a single card such as "As", "td", "T♠". */
export function parseCard(text: string): Card {
  const t = text.trim();
  if (t.length !== 2) throw new CardError(`Invalid card "${text}"`);
  return makeCard(parseRank(t[0]), parseSuit(t[1]));
}

/**
 * Parse a list of cards: "AsKd", "As Kd 7h", "As,Kd". Rejects duplicates.
 */
export function parseCards(text: string): Card[] {
  const clean = text.replace(/[\s,]+/g, '');
  if (clean.length % 2 !== 0) throw new CardError(`Cannot parse cards from "${text}"`);
  const out: Card[] = [];
  for (let i = 0; i < clean.length; i += 2) out.push(parseCard(clean.slice(i, i + 2)));
  assertUniqueCards(out);
  return out;
}

export function cardToString(c: Card): string {
  return RANK_CHARS[rankOf(c)] + SUIT_CHARS[suitOf(c)];
}

export function cardToPretty(c: Card): string {
  return RANK_CHARS[rankOf(c)] + SUIT_SYMBOLS[suitOf(c)];
}

export function cardsToString(cs: readonly Card[], sep = ''): string {
  return cs.map(cardToString).join(sep);
}

export function cardsToPretty(cs: readonly Card[], sep = ' '): string {
  return cs.map(cardToPretty).join(sep);
}

export class DuplicateCardError extends CardError {
  constructor(public card: Card) {
    super(`Duplicate card ${cardToString(card)}`);
  }
}

/** Throws DuplicateCardError if any card appears twice; throws CardError for invalid cards. */
export function assertUniqueCards(cards: readonly Card[]): void {
  let seen = 0n;
  for (const c of cards) {
    if (!isValidCard(c)) throw new CardError(`Invalid card value ${String(c)}`);
    const bit = 1n << BigInt(c);
    if (seen & bit) throw new DuplicateCardError(c);
    seen |= bit;
  }
}

export function findDuplicate(cards: readonly Card[]): Card | null {
  try {
    assertUniqueCards(cards);
    return null;
  } catch (e) {
    if (e instanceof DuplicateCardError) return e.card;
    throw e;
  }
}

/** All 52 cards in canonical order (2c, 2d, 2h, 2s, 3c, …, As). */
export const DECK: readonly Card[] = Array.from({ length: 52 }, (_, i) => i);

/** Build a 52-length 0/1 mask of the given cards. */
export function cardMask(cards: readonly Card[]): Uint8Array {
  const m = new Uint8Array(52);
  for (const c of cards) m[c] = 1;
  return m;
}
