/**
 * Range notation parser and serializer.
 *
 * FORMAT (documented in docs/RANGE_FORMAT.md)
 *   Tokens are separated by commas (whitespace around tokens is ignored).
 *   Each token is a hand specification with an optional weight suffix:
 *     AKs            -> 4 suited combos, weight 1
 *     AKo:0.5        -> 12 offsuit combos, weight 0.5
 *     AK:25%         -> all 16 AK combos, weight 0.25
 *     AsKs:0.75      -> one explicit combo
 *     22+  77-55  QQ -> pairs
 *     A2s+  K9s+  AJo+  -> kicker runs up to one below the high card
 *     A5s-A2s  KTo-K8o  -> explicit kicker ranges (same high card)
 *     T9s-65s        -> connector/gapper ranges (same gap, shifting ranks)
 *     any | random   -> all 1,326 combos
 *   Bracket groups (GTO+/Flopzilla style) apply a percentage weight to every
 *   token inside:   [50]AKo,AQo[/50]
 *   Later tokens OVERRIDE earlier tokens for the same combos (assignment).
 */
import { RANK_CHARS, CardError } from './cards';
import {
  CLASS_COMBOS, NUM_CLASSES, NUM_COMBOS, classFromRanks, classKind, classRanks, parseCombo, comboToString, ClassKind,
} from './combos';
import { Weights, emptyRange } from './range';

export class RangeParseError extends Error {
  constructor(message: string, public token?: string) {
    super(token ? `${message} (token "${token}")` : message);
  }
}

const rankIdx = (ch: string): number => {
  const r = RANK_CHARS.indexOf(ch.toUpperCase());
  if (r < 0) throw new RangeParseError(`Invalid rank "${ch}"`);
  return r;
};

function parseWeight(s: string, token: string): number {
  const t = s.trim();
  let v: number;
  if (t.endsWith('%')) v = Number(t.slice(0, -1)) / 100;
  else v = Number(t);
  if (!Number.isFinite(v) || v < 0 || v > 1 || t === '') {
    throw new RangeParseError('Weight must be between 0 and 1 (or 0%–100%)', token);
  }
  return v;
}

interface ClassSpec { hi: number; lo: number; kinds: ClassKind[] }

function parseClassSpec(s: string, token: string): ClassSpec {
  const m = /^([2-9TJQKA])([2-9TJQKA])([so]?)$/i.exec(s);
  if (!m) throw new RangeParseError('Unrecognized hand', token);
  const a = rankIdx(m[1]), b = rankIdx(m[2]);
  const suf = m[3].toLowerCase();
  if (a === b) {
    if (suf) throw new RangeParseError('Pairs cannot be suited or offsuit', token);
    return { hi: a, lo: a, kinds: ['pair'] };
  }
  const hi = Math.max(a, b), lo = Math.min(a, b);
  const kinds: ClassKind[] = suf === 's' ? ['suited'] : suf === 'o' ? ['offsuit'] : ['suited', 'offsuit'];
  return { hi, lo, kinds };
}

function classesOf(spec: ClassSpec): number[] {
  return spec.kinds.map((k) => classFromRanks(spec.hi, spec.lo, k));
}

/** Expand one hand specification (no weight) to combo ids. */
export function expandHandSpec(spec: string): number[] {
  const token = spec;
  const s = spec.trim();
  if (!s) return [];
  if (/^(any|random|\*|100%)$/i.test(s)) return Array.from({ length: NUM_COMBOS }, (_, i) => i);
  if (/^[2-9TJQKA][cdhs♣♦♥♠][2-9TJQKA][cdhs♣♦♥♠]$/i.test(s)) {
    try {
      return [parseCombo(s)];
    } catch (e) {
      throw new RangeParseError((e as Error).message, token);
    }
  }
  const classes: number[] = [];
  if (s.endsWith('+')) {
    const base = parseClassSpec(s.slice(0, -1), token);
    if (base.kinds[0] === 'pair') {
      for (let r = base.hi; r <= 12; r++) classes.push(classFromRanks(r, r, 'pair'));
    } else {
      for (let k = base.lo; k < base.hi; k++) classes.push(...classesOf({ ...base, lo: k }));
    }
  } else if (s.includes('-')) {
    const [l, r] = s.split('-');
    if (r === undefined || s.split('-').length !== 2) throw new RangeParseError('Bad dash range', token);
    const a = parseClassSpec(l, token), b = parseClassSpec(r, token);
    if (a.kinds.join() !== b.kinds.join()) throw new RangeParseError('Both ends of a dash range must have the same suitedness', token);
    if (a.kinds[0] === 'pair') {
      const top = Math.max(a.hi, b.hi), bot = Math.min(a.hi, b.hi);
      for (let x = bot; x <= top; x++) classes.push(classFromRanks(x, x, 'pair'));
    } else if (a.hi === b.hi) {
      const top = Math.max(a.lo, b.lo), bot = Math.min(a.lo, b.lo);
      for (let k = bot; k <= top; k++) classes.push(...classesOf({ ...a, lo: k }));
    } else {
      const gapA = a.hi - a.lo, gapB = b.hi - b.lo;
      if (gapA !== gapB) throw new RangeParseError('Dash range needs the same high card or the same gap', token);
      const top = Math.max(a.hi, b.hi), bot = Math.min(a.hi, b.hi);
      for (let h = bot; h <= top; h++) classes.push(...classesOf({ ...a, hi: h, lo: h - gapA }));
    }
  } else {
    classes.push(...classesOf(parseClassSpec(s, token)));
  }
  const out: number[] = [];
  for (const c of classes) out.push(...CLASS_COMBOS[c]);
  return out;
}

export interface ParsedToken { spec: string; weight: number; combos: number[] }

/** Tokenize & parse; returns ordered assignments. Throws RangeParseError. */
export function parseRangeTokens(text: string): ParsedToken[] {
  const out: ParsedToken[] = [];
  // Expand bracket groups [50]...[/50] into suffix weights.
  let src = text.replace(/\r?\n/g, ',');
  src = src.replace(/\[(\d+(?:\.\d+)?)\]([^[]*)\[\/\1\]/g, (_m, pct: string, body: string) =>
    body.split(',').map((t) => (t.trim() ? `${t.trim()}:${pct}%` : '')).join(','),
  );
  if (/\[|\]/.test(src)) throw new RangeParseError('Unbalanced bracket group');
  for (const raw of src.split(',')) {
    const t = raw.trim();
    if (!t) continue;
    const idx = t.lastIndexOf(':');
    const spec = idx >= 0 ? t.slice(0, idx).trim() : t;
    const weight = idx >= 0 ? parseWeight(t.slice(idx + 1), t) : 1;
    let combos: number[];
    try {
      combos = expandHandSpec(spec);
    } catch (e) {
      if (e instanceof RangeParseError) throw e;
      if (e instanceof CardError) throw new RangeParseError(e.message, t);
      throw e;
    }
    out.push({ spec, weight, combos });
  }
  return out;
}

export function parseRange(text: string): Weights {
  const w = emptyRange();
  for (const tok of parseRangeTokens(text)) for (const c of tok.combos) w[c] = tok.weight;
  return w;
}

export function tryParseRange(text: string): { ok: true; weights: Weights } | { ok: false; error: string } {
  try {
    return { ok: true, weights: parseRange(text) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// ---- serialization ------------------------------------------------------

export function formatWeight(w: number): string {
  if (w >= 1) return '';
  return ':' + Number(w.toPrecision(6)).toString();
}

/** Serialize a range to compact notation. Round-trips exactly (to 6 significant digits). */
export function rangeToNotation(w: Weights): string {
  const uniform = new Map<string, number[]>(); // weight key -> classes
  const singles: string[] = [];
  for (let cls = 0; cls < NUM_CLASSES; cls++) {
    const ids = CLASS_COMBOS[cls];
    const first = w[ids[0]];
    const isUniform = ids.every((i) => Math.abs(w[i] - first) < 1e-12);
    if (isUniform) {
      if (first > 0) {
        const key = formatWeight(first);
        if (!uniform.has(key)) uniform.set(key, []);
        uniform.get(key)!.push(cls);
      }
    } else {
      for (const i of ids) if (w[i] > 0) singles.push(comboToString(i) + formatWeight(w[i]));
    }
  }
  const parts: string[] = [];
  const keys = [...uniform.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : Number(b.slice(1)) - Number(a.slice(1))));
  for (const key of keys) {
    for (const t of compressClasses(uniform.get(key)!)) parts.push(t + key);
  }
  return [...parts, ...singles].join(',');
}

function compressClasses(classes: number[]): string[] {
  const set = new Set(classes);
  const out: string[] = [];
  // pairs
  const pairs: number[] = [];
  for (let r = 12; r >= 0; r--) if (set.has(classFromRanks(r, r, 'pair'))) pairs.push(r);
  for (const run of runs(pairs)) {
    const top = run[0], bot = run[run.length - 1];
    const R = (x: number) => RANK_CHARS[x] + RANK_CHARS[x];
    if (top === 12 && run.length > 1) out.push(R(bot) + '+');
    else if (run.length === 1) out.push(R(top));
    else out.push(`${R(top)}-${R(bot)}`);
  }
  for (const kind of ['suited', 'offsuit'] as const) {
    const suf = kind === 'suited' ? 's' : 'o';
    for (let h = 12; h >= 1; h--) {
      const kick: number[] = [];
      for (let k = h - 1; k >= 0; k--) if (set.has(classFromRanks(h, k, kind))) kick.push(k);
      for (const run of runs(kick)) {
        const top = run[0], bot = run[run.length - 1];
        const H = RANK_CHARS[h];
        if (top === h - 1 && run.length > 1) out.push(`${H}${RANK_CHARS[bot]}${suf}+`);
        else if (run.length === 1) out.push(`${H}${RANK_CHARS[top]}${suf}`);
        else out.push(`${H}${RANK_CHARS[top]}${suf}-${H}${RANK_CHARS[bot]}${suf}`);
      }
    }
  }
  return out;
}

function runs(desc: number[]): number[][] {
  const out: number[][] = [];
  for (const x of desc) {
    const last = out[out.length - 1];
    if (last && last[last.length - 1] === x + 1) last.push(x);
    else out.push([x]);
  }
  return out;
}

/** CSV: header "combo,weight", one row per non-zero combo. */
export function rangeToCSV(w: Weights): string {
  const rows = ['combo,weight'];
  for (let i = 0; i < NUM_COMBOS; i++) if (w[i] > 0) rows.push(`${comboToString(i)},${w[i]}`);
  return rows.join('\n');
}

export function rangeFromCSV(text: string): Weights {
  const w = emptyRange();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const [n, line] of lines.entries()) {
    const [a, b] = line.split(/[,;\t]/).map((x) => x.trim());
    if (n === 0 && /combo|hand/i.test(a)) continue;
    const weight = b === undefined ? 1 : parseWeight(b, line);
    for (const id of expandHandSpec(a)) w[id] = weight;
  }
  return w;
}

export { classKind, classRanks };
