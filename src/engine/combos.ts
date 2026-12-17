/**
 * Combination engine: all 1,326 unique two-card starting combinations.
 *
 * Canonical ordering: a combo is stored as [hi, lo] with hi > lo (card ints).
 * Combo IDs are stable: they are assigned by iterating hi = 1..51, lo = 0..hi-1.
 *
 * The 169 "hand classes" (AA, AKs, AKo, …) are ONLY a view over combos. Every
 * calculation in the app works on the 1,326 combos.
 *
 * Matrix layout (13 × 13): row/col 0 = Ace … 12 = Deuce.
 *   diagonal         -> pairs
 *   above diagonal   -> suited  (row = high rank, col = low rank)
 *   below diagonal   -> offsuit (row = low rank,  col = high rank)
 */
import { Card, RANK_CHARS, cardToString, cardToPretty, rankOf, suitOf, parseCard, CardError } from './cards';

export const NUM_COMBOS = 1326;
export const NUM_CLASSES = 169;

export type ComboId = number;

export const COMBO_HI = new Uint8Array(NUM_COMBOS);
export const COMBO_LO = new Uint8Array(NUM_COMBOS);
/** combo index for (a,b) in either order; -1 on the diagonal. */
export const COMBO_INDEX = new Int16Array(52 * 52).fill(-1);
/** class index (row*13+col) for each combo */
export const COMBO_CLASS = new Uint8Array(NUM_COMBOS);
/** combos of each class */
export const CLASS_COMBOS: ComboId[][] = Array.from({ length: NUM_CLASSES }, () => []);

export type ClassKind = 'pair' | 'suited' | 'offsuit';

(() => {
  let i = 0;
  for (let hi = 1; hi < 52; hi++) {
    for (let lo = 0; lo < hi; lo++) {
      COMBO_HI[i] = hi;
      COMBO_LO[i] = lo;
      COMBO_INDEX[hi * 52 + lo] = i;
      COMBO_INDEX[lo * 52 + hi] = i;
      const cls = classOfCards(hi, lo);
      COMBO_CLASS[i] = cls;
      CLASS_COMBOS[cls].push(i);
      i++;
    }
  }
  if (i !== NUM_COMBOS) throw new Error('combo generation failed');
})();

function classOfCards(a: Card, b: Card): number {
  const ra = rankOf(a), rb = rankOf(b);
  const hiR = Math.max(ra, rb), loR = Math.min(ra, rb);
  if (ra === rb) return (12 - hiR) * 13 + (12 - hiR);
  if (suitOf(a) === suitOf(b)) return (12 - hiR) * 13 + (12 - loR);
  return (12 - loR) * 13 + (12 - hiR);
}

export function comboId(a: Card, b: Card): ComboId {
  if (a === b) throw new CardError('A combo needs two different cards');
  return COMBO_INDEX[a * 52 + b];
}

export function comboCards(id: ComboId): [Card, Card] {
  return [COMBO_HI[id], COMBO_LO[id]];
}

export function comboContains(id: ComboId, card: Card): boolean {
  return COMBO_HI[id] === card || COMBO_LO[id] === card;
}

export function combosOverlap(a: ComboId, b: ComboId): boolean {
  const a1 = COMBO_HI[a], a2 = COMBO_LO[a], b1 = COMBO_HI[b], b2 = COMBO_LO[b];
  return a1 === b1 || a1 === b2 || a2 === b1 || a2 === b2;
}

/** "AsKs" – canonical text, higher card first by rank then suit. */
export function comboToString(id: ComboId): string {
  return cardToString(COMBO_HI[id]) + cardToString(COMBO_LO[id]);
}
export function comboToPretty(id: ComboId): string {
  return cardToPretty(COMBO_HI[id]) + cardToPretty(COMBO_LO[id]);
}
export function parseCombo(text: string): ComboId {
  const t = text.trim();
  if (t.length !== 4) throw new CardError(`Invalid combo "${text}"`);
  const a = parseCard(t.slice(0, 2)), b = parseCard(t.slice(2));
  if (a === b) throw new CardError(`Duplicate card in combo "${text}"`);
  return comboId(a, b);
}

// ---- classes -------------------------------------------------------------

export const classRow = (cls: number) => Math.floor(cls / 13);
export const classCol = (cls: number) => cls % 13;
export const classAt = (row: number, col: number) => row * 13 + col;

export function classKind(cls: number): ClassKind {
  const r = classRow(cls), c = classCol(cls);
  return r === c ? 'pair' : c > r ? 'suited' : 'offsuit';
}

/** ranks (0..12, 12 = ace) of a class: [high, low] */
export function classRanks(cls: number): [number, number] {
  const r = classRow(cls), c = classCol(cls);
  if (r === c) return [12 - r, 12 - r];
  if (c > r) return [12 - r, 12 - c];
  return [12 - c, 12 - r];
}

export function className(cls: number): string {
  const [h, l] = classRanks(cls);
  const k = classKind(cls);
  return RANK_CHARS[h] + RANK_CHARS[l] + (k === 'pair' ? '' : k === 'suited' ? 's' : 'o');
}

export const CLASS_NAMES: string[] = Array.from({ length: NUM_CLASSES }, (_, i) => className(i));
const CLASS_BY_NAME = new Map(CLASS_NAMES.map((n, i) => [n, i]));

export function classFromName(name: string): number {
  const n = name.length === 3 ? name[0].toUpperCase() + name[1].toUpperCase() + name[2].toLowerCase() : name.toUpperCase();
  const idx = CLASS_BY_NAME.get(n);
  if (idx === undefined) throw new CardError(`Unknown hand class "${name}"`);
  return idx;
}

export function classFromRanks(hi: number, lo: number, kind: ClassKind): number {
  if (kind === 'pair') return classAt(12 - hi, 12 - hi);
  const h = Math.max(hi, lo), l = Math.min(hi, lo);
  return kind === 'suited' ? classAt(12 - h, 12 - l) : classAt(12 - l, 12 - h);
}

export const classComboCount = (cls: number) => CLASS_COMBOS[cls].length;

/** Describe the suit pattern of a combo ("suited", "offsuit", "pair"). */
export function comboKind(id: ComboId): ClassKind {
  return classKind(COMBO_CLASS[id]);
}

export const ALL_COMBOS: readonly ComboId[] = Array.from({ length: NUM_COMBOS }, (_, i) => i);
