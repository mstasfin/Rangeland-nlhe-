/**
 * Flop Bucket Drill sub-buckets: the drill's bucketing rules (its `ruleN`, CPFS tiers and Thick types),
 * ported so the combo pop-up can show the same 6 hand buckets / 18 sub-buckets.
 *
 * These are rule-based study labels for a hand on a board (any two cards, no range involved),
 * separate from RangeLab's own bucket engine, which grades hands against a counter-range.
 * On the flop the rules reproduce the drill's rule ladder; the drill's answer key differs on a few cells.
 */
import { Card, rankOf, suitOf, RANK_CHARS } from './cards';
import { NUM_COMBOS, comboCards } from './combos';
import { evaluate } from './evaluator';

export const DRILL_PARENTS = ['CPFS', 'Thick value', 'Thin value', 'SDV', 'Draws', 'Air'] as const;
/** parent bucket of each of the 18 sub-buckets */
export const DRILL_PAR = [0, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4, 4, 5, 5, 5, 5];
export const DRILL_LEAVES = [
  'CPFS · stack-off core', 'Thick value', 'Thin value + draw', 'Top pair, weak kicker', '2nd pair / pairs below top', 'Weak flush / trips kicker',
  'SDV + draw', 'Bluff-catcher', 'Weak pair', 'High card + blocker/backdoor', 'Plain high card',
  'Draw: high equity (12+ outs)', 'Draw: medium (8–10 outs)', 'Draw: low (4–7 outs)',
  'Premium bluff (blocker + backdoor)', 'Blocker bluff', 'Backdoor / overcard float', 'Give-up',
];
export const DRILL_LEAF_NOTES = [
  'The stack-off core: you are happy to get all the money in. Build the pot and raise.',
  'Strong value: bet for value on most streets and rarely fold.',
  'Thin value with a draw: bet or raise for value and protection.',
  'Top pair with a weak kicker: value for 1–2 streets, then control the pot.',
  'Second pair with a good kicker, or a pair below the top card: small bets, check-call.',
  'Weak flushes or trips-board kickers: pot control.',
  'Showdown value plus a draw: semi-bluff or check-raise candidate.',
  'Bluff-catcher: check-call for 1–2 streets.',
  'Weak pair: pot control, check down.',
  'High card with a blocker or backdoor: can turn into a bluff.',
  'Plain high card: check down.',
  'High-equity draw (about 12+ outs): play it fast.',
  'Medium-equity draw (about 8–10 outs).',
  'Low-equity draw (about 4–7 outs).',
  'Premium bluff: a blocker plus a backdoor.',
  'Blocker bluff: blocker only.',
  'Backdoor / overcard float: continue cheaply, can bluff later.',
  'Give-up: check/fold.',
];
export const CPFS_TIERS = ['Nut', 'Strong', 'Vulnerable'] as const;
export const CPFS_TIER_NOTES = ['at most 2% of all hands beat it', '2–6% of all hands beat it', 'more than 6% of all hands beat it'];
export const THICK_TYPES = ['Top two pair', 'Other two pair', 'Overpair', 'TPTK', 'TP good kicker', 'Flush / trips'] as const;

export interface DrillBucket {
  parent: number;
  leaf: number;
  /** why: the rule that placed it */
  rule: string;
  /** CPFS only: Nut / Strong / Vulnerable and how many of the possible hands beat it */
  tier?: { t: number; better: number; pool: number };
  /** Thick value only: its type */
  thick?: number;
}

const straightTop = (pres: boolean[]) => {
  for (let t = 12; t >= 3; t--) {
    let ok = true;
    for (let k = 0; k < 5; k++) { const r = t - k; if (!pres[r < 0 ? 12 : r]) { ok = false; break; } }
    if (ok) return t;
  }
  return -1;
};
const ev = (cs: Card[]) => evaluate(cs);
const cat = (v: number) => v >> 20;

// ---- CPFS tiers vs all two-card hands (with card removal) ----
const tierCache = new Map<string, { t: Int8Array; better: Uint16Array; pool: Uint16Array }>();
let cardCombos: number[][] | null = null;
function byCard() {
  if (cardCombos) return cardCombos;
  cardCombos = Array.from({ length: 52 }, () => []);
  for (let i = 0; i < NUM_COMBOS; i++) { const [x, y] = comboCards(i); cardCombos[x].push(i); cardCombos[y].push(i); }
  return cardCombos;
}
export function cpfsTiers(board: Card[]) {
  const key = board.join(',');
  const hit = tierCache.get(key);
  if (hit) return hit;
  const dead = new Set(board), v = new Int32Array(NUM_COMBOS).fill(-1), h = [...board, 0, 0], vals: number[] = [];
  for (let i = 0; i < NUM_COMBOS; i++) {
    const [x, y] = comboCards(i);
    if (dead.has(x) || dead.has(y)) continue;
    h[board.length] = x; h[board.length + 1] = y;
    v[i] = ev(h); vals.push(v[i]);
  }
  vals.sort((a, c) => a - c);
  const n = vals.length, better = new Uint16Array(NUM_COMBOS), pool = new Uint16Array(NUM_COMBOS), t = new Int8Array(NUM_COMBOS).fill(-1), CC = byCard();
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (v[i] < 0) continue;
    let lo = 0, hi = n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (vals[m] <= v[i]) lo = m + 1; else hi = m; }
    const [x, y] = comboCards(i);
    let bt = n - lo, ov = 0;
    for (const j of CC[x]) { if (v[j] < 0) continue; ov++; if (v[j] > v[i]) bt--; }
    for (const j of CC[y]) { if (j === i || v[j] < 0) continue; ov++; if (v[j] > v[i]) bt--; }
    better[i] = bt; pool[i] = n - ov;
    const f = bt / pool[i];
    t[i] = f <= 0.02 ? 0 : f <= 0.06 ? 1 : 2;
  }
  const o = { t, better, pool };
  if (tierCache.size > 40) tierCache.clear();
  tierCache.set(key, o);
  return o;
}

/** Thick-value type of a combo on a board (index into THICK_TYPES). */
export function thickType(board: Card[], combo: number): number {
  const br = board.map(rankOf), bs = new Set(br), ur = [...bs].sort((x, y) => y - x), top = ur[0];
  let tk = 12; while (tk >= 0 && bs.has(tk)) tk--;
  const [x, y] = comboCards(combo), ra = rankOf(x), rb = rankOf(y);
  if (ra === rb) return ra > top ? 2 : 5;
  if (bs.has(ra) && bs.has(rb)) return (ra === ur[0] || rb === ur[0]) && (ra === ur[1] || rb === ur[1]) ? 0 : 1;
  if (ra === top || rb === top) return (ra === top ? rb : ra) === tk ? 3 : 4;
  return 5;
}

/** The drill's rules for one combo on a 3-, 4- or 5-card board. Returns null if a card is on the board. */
export function drillBucket(combo: number, board: Card[]): DrillBucket | null {
  const h = comboCards(combo) as Card[];
  if (board.length < 3 || h.some((c) => board.includes(c))) return null;
  const b = board, n = b.length, river = n === 5, all = [...h, ...b];
  const rc = Array(13).fill(0), sc = [0, 0, 0, 0], brc = Array(13).fill(0), bsc = [0, 0, 0, 0];
  all.forEach((c) => { rc[rankOf(c)]++; sc[suitOf(c)]++; });
  b.forEach((c) => { brc[rankOf(c)]++; bsc[suitOf(c)]++; });
  const br = b.map(rankOf).sort((x, y) => y - x), bd = [...new Set(br)], hr = h.map(rankOf).sort((x, y) => y - x), pocket = hr[0] === hr[1], bc = (r: number) => brc[r];
  const pres = rc.map((x) => x > 0), stt = straightTop(pres), fs = sc.findIndex((x) => x >= 5), V = ev(all), ct = cat(V);
  const plays = river && ev(b) === V, bpaired = bd.some((r) => bc(r) >= 2);
  const good = (k: number) => k >= 10 || (k === 9 && bd[0] !== 12) || (k === 8 && bd[0] < 11);
  let fd = false, bdfd = false, sd = 0;
  if (!river && fs < 0) {
    for (let s = 0; s < 4; s++) {
      const hs = h.filter((c) => suitOf(c) === s).length;
      if (!hs) continue;
      if (sc[s] === 4) fd = true; else if (sc[s] === 3 && n === 3) bdfd = true;
    }
    if (stt < 0) {
      const bp = brc.map((x) => x > 0);
      for (let r = 0; r < 13; r++) {
        if (pres[r]) continue;
        const p2 = pres.slice(); p2[r] = true;
        const b2 = bp.slice(); b2[r] = true;
        if (straightTop(p2) >= 0 && straightTop(b2) < 0) sd++;
      }
    }
  }
  const real = fd || sd > 0, oc = hr.filter((r) => r > br[0] && !pocket).length, kq = hr[0] === 10 || hr[0] === 11;
  const topFree = (s: number) => [...Array(13).keys()].reverse().find((r) => !b.some((c) => rankOf(c) === r && suitOf(c) === s))!;
  const fsu = bsc.findIndex((x) => x >= (n === 3 ? 2 : 3));
  const blk = fsu >= 0 && h.some((c) => suitOf(c) === fsu && rankOf(c) === topFree(fsu));
  const R = RANK_CHARS;
  const kick = (k: number, why: string) => `${why}: ${R[k]} kicker is ${good(k) ? 'good' : 'weak'} (good = T+; Q+ on A-high boards, J+ on K-high boards)`;
  const out = (parent: number, rule: string, leaf: number): DrillBucket => ({ parent, rule, leaf });
  const T = (txt: string, l: number) => (real ? out(2, txt + ' — also has a real draw', 2) : out(2, txt, l));
  const D = (txt: string, l: number) => (real ? out(3, txt + ' — also has a real draw', 6) : out(3, txt, l));
  const kickRule = (why: string) => {
    const k = hr[0];
    return k === 12 ? out(1, why + ' with an A kicker', 1) : k >= 10 ? out(2, `${why} with a ${R[k]} kicker`, 5) : k >= 8 ? out(3, `${why} with a ${R[k]} kicker`, 10) : out(5, `${why} with only a ${R[k]}`, 17);
  };
  let res: DrillBucket | null = null;
  if (plays && cat(ev(b)) >= 4) {
    const bn = ['', '', '', '', 'straight', 'flush', 'full house', 'quads', 'straight flush'][cat(ev(b))];
    res = out(3, `Playing the board: the ${bn} is on the board and your hole cards don't improve it`, 7);
  } else if (!plays) {
    if (ct === 7 && rc.findIndex((x) => x === 4) >= 0 && brc[rc.findIndex((x) => x === 4)] === 4) res = kickRule('Quads on board');
    else if (ct >= 6) res = out(0, ct === 8 ? 'Straight flush' : ct === 7 ? 'Quads' : 'Full house', 0);
    else if (fs >= 0) {
      const top = topFree(fs), hs = h.filter((c) => suitOf(c) === fs).map(rankOf), mx = Math.max(...hs);
      if (hs.includes(top)) res = out(0, 'Nut flush', 0);
      else if (mx >= top - 2) res = out(0, 'Near-nut flush (top-3 flush card)', 0);
      else {
        const Tt = cpfsTiers(b);
        if (Tt.t[combo] >= 0 && Tt.t[combo] <= 1) res = out(0, `Flush (${R[mx]}-high flush card): only ${(100 * Tt.better[combo] / Tt.pool[combo]).toFixed(1)}% of possible hands beat it`, 0);
        else res = mx >= 7 ? out(1, `Weaker flush, ${R[mx]}-high flush card (9+)`, 1) : out(2, `Weak flush, only ${R[mx]}-high`, 5);
      }
    } else if (stt >= 0) res = out(0, 'Straight', 0);
    else if (ct === 3) {
      const r = rc.lastIndexOf(3);
      res = bc(r) === 3 ? kickRule('Board trips') : out(0, pocket ? 'Set' : 'Trips', 0);
    } else {
      const hp: number[] = [];
      if (pocket && !bc(hr[0])) hp.push(hr[0]);
      else h.forEach((c) => { if (bc(rankOf(c)) === 1 && !hp.includes(rankOf(c))) hp.push(rankOf(c)); });
      if (hp.length >= 2) res = out(1, 'Two pair using both hole cards', 1);
      else if (hp.length === 1) {
        const r = hp[0];
        if (pocket) {
          if (r > br[0]) res = out(1, bpaired ? 'Overpair (paired board)' : 'Overpair', 1);
          else if (r > bd[1]) res = T(bpaired && n === 3 ? 'Pocket pair between the board cards (paired board)' : 'Pocket pair between the top and middle card', 4);
          else if (r < br[br.length - 1]) res = D(bpaired && n === 3 ? 'Pocket pair below the board (paired board)' : 'Underpair (below every board card)', 8);
          else res = D('Pocket pair below the middle card', 7);
        } else {
          const pos = bd.indexOf(r), k = hr.find((x) => x !== r)!, pb = bpaired && n === 3 ? ' (paired board)' : '';
          if (pos === 0) res = good(k) ? out(1, kick(k, 'Top pair' + pb), 1) : T(kick(k, 'Top pair' + pb), 3);
          else if (pos === 1) res = good(k) ? T(kick(k, (bpaired && n === 3 ? 'Lower pair' : 'Second pair') + pb), 4) : D(kick(k, (bpaired && n === 3 ? 'Lower pair' : 'Second pair') + pb), bpaired ? 8 : 7);
          else res = D(pos === bd.length - 1 ? 'Bottom pair' : 'Third pair or lower', 8);
        }
      }
    }
  }
  if (!res && real) {
    const leaf = (fd && sd) || (sd >= 2 && oc === 2) ? 11 : sd >= 2 || fd || (sd === 1 && oc === 2) ? 12 : 13;
    res = out(4, `No pair + ${[fd && 'flush draw', sd >= 2 && 'open-ender / double gutshot', sd === 1 && 'gutshot'].filter(Boolean).join(' + ')}${oc ? ` + ${oc} overcard${oc > 1 ? 's' : ''}` : ''}`, leaf);
  }
  if (!res) {
    const pre = plays ? 'Playing the board; ' : '';
    if (hr[0] === 12) res = out(3, pre + 'No pair, no draw, but Ace-high', bdfd || blk ? 9 : 10);
    else if (hr[0] === 11 && hr[1] >= 8) res = out(3, pre + `K${R[hr[1]]} high, no pair, no draw`, bdfd || blk ? 9 : 10);
    else {
      const al = n === 3 ? (bdfd ? (kq ? 14 : 16) : kq ? 15 : oc ? 16 : 17) : river ? (kq || blk ? 15 : 17) : kq ? 15 : oc ? 16 : 17;
      res = out(5, pre + (river ? 'No pair, nothing to draw to' : 'No pair, no draw') + ', not A-high or KT+', al);
    }
  }
  if (res.parent === 0) { const Tt = cpfsTiers(b); res.tier = { t: Tt.t[combo], better: Tt.better[combo], pool: Tt.pool[combo] }; }
  if (res.parent === 1) res.thick = thickType(b, combo);
  return res;
}

const allCache = new Map<string, (DrillBucket | null)[]>();
/** Drill buckets for all 1,326 combos on a board (null = a hole card is on the board). Cached per board. */
export function drillAll(board: Card[]): (DrillBucket | null)[] | null {
  if (board.length < 3) return null;
  const key = board.join(',');
  let a = allCache.get(key);
  if (!a) {
    a = Array.from({ length: NUM_COMBOS }, (_, i) => drillBucket(i, board));
    if (allCache.size > 20) allCache.clear();
    allCache.set(key, a);
  }
  return a;
}

/** Highlight keys: e:<engine bucket>, p:<parent>, l:<leaf>, t:<CPFS tier>, k:<Thick type> */
export function drillMatches(d: DrillBucket | null, key: string): boolean {
  if (!d) return false;
  const [k, v] = key.split(':');
  const n = Number(v);
  if (k === 'p') return d.parent === n;
  if (k === 'l') return d.leaf === n;
  if (k === 't') return d.parent === 0 && d.tier?.t === n;
  if (k === 'k') return d.parent === 1 && d.thick === n;
  return false;
}
