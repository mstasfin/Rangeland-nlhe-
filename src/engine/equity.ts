/**
 * Equity engine.
 *
 * Two-player exact enumeration uses a per-runout sweep: all live combos are
 * sorted by score and, for each combo of player A, the weight of player B's
 * combos it beats / ties is obtained by inclusion–exclusion over shared cards.
 * This handles card removal between the two ranges exactly, and costs
 * O(runouts × n log n) instead of O(runouts × n²).
 *
 * Joint distribution: P(a, b, runout) ∝ wA[a] · wB[b] · [a, b, runout, board, dead
 * all disjoint]. Incompatible pairs are excluded and the result renormalized.
 *
 * Monte Carlo (any number of players): combos are sampled from each weighted
 * range, colliding samples are rejected (which yields the same joint
 * distribution), and a runout is dealt from the remaining deck. A seeded PRNG
 * makes results reproducible; the standard error is reported.
 */
import { Card, assertUniqueCards } from './cards';
import { COMBO_HI, COMBO_LO, NUM_COMBOS, comboId } from './combos';
import { evaluateHand } from './evaluator';
import { Weights } from './range';

export type EquityPlayer = { kind: 'hand'; cards: [Card, Card] } | { kind: 'range'; weights: Weights };

export interface EquityRequest {
  board: Card[];
  dead?: Card[];
  players: EquityPlayer[];
  method?: 'auto' | 'exact' | 'montecarlo';
  samples?: number;
  seed?: number;
  /** max (runouts × live combos) for exact enumeration in auto mode */
  exactLimit?: number;
}

export interface EquityResult {
  method: 'exact' | 'montecarlo';
  equity: number[];
  win: number[];
  tie: number[];
  /** per-combo equity for each player (NaN where the combo carries no weight) */
  perCombo: Float64Array[];
  /** weight of each player's combo used (for range players) */
  comboWeight: Float64Array[];
  trials: number;
  stderr: number[] | null;
  /** fraction of sampled deals rejected due to card collisions (MC) */
  rejectionRate?: number;
  note?: string;
}

export class EquityError extends Error {}

export interface Hooks {
  onProgress?: (fraction: number) => void;
  shouldCancel?: () => boolean;
}

function toWeights(p: EquityPlayer): Weights {
  if (p.kind === 'range') return p.weights;
  const w = new Float64Array(NUM_COMBOS);
  w[comboId(p.cards[0], p.cards[1])] = 1;
  return w;
}

function validate(req: EquityRequest) {
  if (req.board.length > 5 || req.board.length === 1 || req.board.length === 2) throw new EquityError('Board must have 0, 3, 4 or 5 cards');
  const known = [...req.board, ...(req.dead ?? [])];
  const handCards: Card[] = [];
  for (const p of req.players) if (p.kind === 'hand') handCards.push(...p.cards);
  try {
    assertUniqueCards([...known, ...handCards]);
  } catch (e) {
    throw new EquityError(`Incompatible cards: ${(e as Error).message}`);
  }
  if (req.players.length < 2) throw new EquityError('Need at least two players');
}

/** Live combos for a player after board/dead removal. */
function liveList(w: Weights, deadMask: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < NUM_COMBOS; i++) if (w[i] > 0 && !deadMask[COMBO_HI[i]] && !deadMask[COMBO_LO[i]]) out.push(i);
  return out;
}

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

export function estimateExactWork(req: EquityRequest): number {
  const dead = new Uint8Array(52);
  for (const c of [...req.board, ...(req.dead ?? [])]) dead[c] = 1;
  let handCards = 0, live = 0;
  for (const p of req.players) {
    if (p.kind === 'hand') { handCards += 2; live += 1; }
    else live += liveList(p.weights, dead).length;
  }
  const deckSize = 52 - req.board.length - (req.dead?.length ?? 0) - handCards;
  return binom(deckSize, 5 - req.board.length) * live;
}

export function computeEquity(req: EquityRequest, hooks: Hooks = {}): EquityResult {
  validate(req);
  const method = req.method ?? 'auto';
  const allHands = req.players.every((p) => p.kind === 'hand');
  const limit = req.exactLimit ?? 3e7;
  const work = estimateExactWork(req);
  const wantExact = method === 'exact' || (method === 'auto' && work <= limit);
  if (wantExact && req.players.length === 2) return exactTwoPlayer(req, hooks);
  if (wantExact && allHands) return exactMultiHands(req, hooks);
  if (method === 'exact') throw new EquityError('Exact multiway enumeration with ranges is not supported; use Monte Carlo.');
  return monteCarlo(req, hooks);
}

// --------------------------------------------------------------------------
// Exact, two players
// --------------------------------------------------------------------------
function exactTwoPlayer(req: EquityRequest, hooks: Hooks): EquityResult {
  const wA = toWeights(req.players[0]);
  const wB = toWeights(req.players[1]);
  const deadMask = new Uint8Array(52);
  for (const c of [...req.board, ...(req.dead ?? [])]) deadMask[c] = 1;
  const liveA = liveList(wA, deadMask);
  const liveB = liveList(wB, deadMask);
  if (!liveA.length || !liveB.length) throw new EquityError('A range is empty after card removal');
  // cards that every runout can skip: hand players' cards
  const skip = new Uint8Array(deadMask);
  for (const p of req.players) if (p.kind === 'hand') { skip[p.cards[0]] = 1; skip[p.cards[1]] = 1; }
  const deck: Card[] = [];
  for (let c = 0; c < 52; c++) if (!skip[c]) deck.push(c);
  const k = 5 - req.board.length;
  const total = binom(deck.length, k);

  const union = [...new Set([...liveA, ...liveB])];
  const scores = new Int32Array(NUM_COMBOS);
  const numA = new Float64Array(NUM_COMBOS), denA = new Float64Array(NUM_COMBOS);
  const numB = new Float64Array(NUM_COMBOS), denB = new Float64Array(NUM_COMBOS);
  let winA = 0, tieW = 0, denTotal = 0;

  const board = new Array<Card>(5);
  for (let i = 0; i < req.board.length; i++) board[i] = req.board[i];
  const used = new Uint8Array(52);
  const active: number[] = [];
  const cardLessB = new Float64Array(52), cardLessA = new Float64Array(52);
  const cardTieB = new Float64Array(52), cardTieA = new Float64Array(52);
  const cardAllB = new Float64Array(52), cardAllA = new Float64Array(52);

  let done = 0;
  const idx = new Array<number>(k).fill(0);
  const runout = (): void => {
    // evaluate
    active.length = 0;
    let allB = 0, allA = 0;
    cardAllB.fill(0); cardAllA.fill(0);
    for (const i of union) {
      const a = COMBO_HI[i], b = COMBO_LO[i];
      if (used[a] || used[b]) continue;
      scores[i] = evaluateHand(a, b, board);
      active.push(i);
      const wb = wB[i], wa = wA[i];
      allB += wb; cardAllB[a] += wb; cardAllB[b] += wb;
      allA += wa; cardAllA[a] += wa; cardAllA[b] += wa;
    }
    active.sort((x, y) => scores[x] - scores[y]);
    cardLessB.fill(0); cardLessA.fill(0);
    let lessB = 0, lessA = 0;
    let g = 0;
    const n = active.length;
    while (g < n) {
      let h = g;
      const s = scores[active[g]];
      while (h < n && scores[active[h]] === s) h++;
      // tie group sums
      let tieB = 0, tieA = 0;
      for (let t = g; t < h; t++) {
        const i = active[t], a = COMBO_HI[i], b = COMBO_LO[i];
        tieB += wB[i]; cardTieB[a] += wB[i]; cardTieB[b] += wB[i];
        tieA += wA[i]; cardTieA[a] += wA[i]; cardTieA[b] += wA[i];
      }
      for (let t = g; t < h; t++) {
        const i = active[t], a = COMBO_HI[i], b = COMBO_LO[i];
        const wa = wA[i], wb = wB[i];
        if (wa > 0) {
          const less = lessB - cardLessB[a] - cardLessB[b];
          const tie = tieB - cardTieB[a] - cardTieB[b] + wB[i];
          const den = allB - cardAllB[a] - cardAllB[b] + wB[i];
          numA[i] += less + tie / 2;
          denA[i] += den;
          winA += wa * less;
          tieW += wa * tie;
          denTotal += wa * den;
        }
        if (wb > 0) {
          const less = lessA - cardLessA[a] - cardLessA[b];
          const tie = tieA - cardTieA[a] - cardTieA[b] + wA[i];
          const den = allA - cardAllA[a] - cardAllA[b] + wA[i];
          numB[i] += less + tie / 2;
          denB[i] += den;
        }
      }
      for (let t = g; t < h; t++) {
        const i = active[t], a = COMBO_HI[i], b = COMBO_LO[i];
        cardTieB[a] = 0; cardTieB[b] = 0; cardTieA[a] = 0; cardTieA[b] = 0;
        lessB += wB[i]; cardLessB[a] += wB[i]; cardLessB[b] += wB[i];
        lessA += wA[i]; cardLessA[a] += wA[i]; cardLessA[b] += wA[i];
      }
      g = h;
    }
  };

  if (k === 0) {
    runout();
    done = 1;
  } else {
    // iterate k-combinations of deck
    for (let i = 0; i < k; i++) idx[i] = i;
    const step = Math.max(1, Math.floor(total / 100));
    for (;;) {
      for (let i = 0; i < k; i++) { const c = deck[idx[i]]; board[req.board.length + i] = c; used[c] = 1; }
      for (const c of req.board) used[c] = 1;
      runout();
      for (let i = 0; i < k; i++) used[deck[idx[i]]] = 0;
      done++;
      if (done % step === 0) {
        hooks.onProgress?.(done / total);
        if (hooks.shouldCancel?.()) throw new EquityError('Cancelled');
      }
      let p = k - 1;
      while (p >= 0 && idx[p] === deck.length - k + p) p--;
      if (p < 0) break;
      idx[p]++;
      for (let q = p + 1; q < k; q++) idx[q] = idx[q - 1] + 1;
    }
  }
  if (denTotal <= 0) throw new EquityError('No compatible combinations between the two ranges');
  const perA = new Float64Array(NUM_COMBOS).fill(NaN), perB = new Float64Array(NUM_COMBOS).fill(NaN);
  for (const i of liveA) if (denA[i] > 0) perA[i] = numA[i] / denA[i];
  for (const i of liveB) if (denB[i] > 0) perB[i] = numB[i] / denB[i];
  const eqA = (winA + tieW / 2) / denTotal;
  const win = winA / denTotal, tie = tieW / denTotal;
  hooks.onProgress?.(1);
  return {
    method: 'exact', equity: [eqA, 1 - eqA], win: [win, 1 - win - tie], tie: [tie, tie],
    perCombo: [perA, perB], comboWeight: [denA, denB], trials: done, stderr: null,
  };
}

// --------------------------------------------------------------------------
// Exact, multiway with known hands only
// --------------------------------------------------------------------------
function exactMultiHands(req: EquityRequest, hooks: Hooks): EquityResult {
  const hands = req.players.map((p) => (p as { cards: [Card, Card] }).cards);
  const used = new Uint8Array(52);
  for (const c of [...req.board, ...(req.dead ?? [])]) used[c] = 1;
  for (const h of hands) { used[h[0]] = 1; used[h[1]] = 1; }
  const deck: Card[] = [];
  for (let c = 0; c < 52; c++) if (!used[c]) deck.push(c);
  const k = 5 - req.board.length;
  const N = hands.length;
  const share = new Float64Array(N), wins = new Float64Array(N), ties = new Float64Array(N);
  const board = [...req.board];
  let trials = 0;
  const total = binom(deck.length, k);
  const step = Math.max(1, Math.floor(total / 100));
  const sc = new Array<number>(N);
  const evalOne = () => {
    let best = -1, nb = 0;
    for (let p = 0; p < N; p++) {
      sc[p] = evaluateHand(hands[p][0], hands[p][1], board);
      if (sc[p] > best) { best = sc[p]; nb = 1; } else if (sc[p] === best) nb++;
    }
    for (let p = 0; p < N; p++) if (sc[p] === best) {
      share[p] += 1 / nb;
      if (nb === 1) wins[p]++; else ties[p]++;
    }
    trials++;
    if (trials % step === 0) {
      hooks.onProgress?.(trials / total);
      if (hooks.shouldCancel?.()) throw new EquityError('Cancelled');
    }
  };
  const rec = (start: number, left: number) => {
    if (left === 0) { evalOne(); return; }
    for (let i = start; i <= deck.length - left; i++) {
      board.push(deck[i]);
      rec(i + 1, left - 1);
      board.pop();
    }
  };
  rec(0, k);
  const perCombo = hands.map((h, p) => { const a = new Float64Array(NUM_COMBOS).fill(NaN); a[comboId(h[0], h[1])] = share[p] / trials; return a; });
  return {
    method: 'exact', equity: [...share].map((x) => x / trials), win: [...wins].map((x) => x / trials), tie: [...ties].map((x) => x / trials),
    perCombo, comboWeight: hands.map(() => new Float64Array(NUM_COMBOS)), trials, stderr: null,
  };
}

// --------------------------------------------------------------------------
// Monte Carlo
// --------------------------------------------------------------------------
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Sampler {
  ids: Int32Array;
  cum: Float64Array;
  total: number;
  constructor(w: Weights, dead: Uint8Array) {
    const ids: number[] = [];
    const cum: number[] = [];
    let s = 0;
    for (let i = 0; i < NUM_COMBOS; i++) {
      if (w[i] > 0 && !dead[COMBO_HI[i]] && !dead[COMBO_LO[i]]) { s += w[i]; ids.push(i); cum.push(s); }
    }
    this.ids = Int32Array.from(ids);
    this.cum = Float64Array.from(cum);
    this.total = s;
  }
  sample(rng: () => number): number {
    const x = rng() * this.total;
    let lo = 0, hi = this.cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.cum[m] > x) hi = m; else lo = m + 1; }
    return this.ids[lo];
  }
}

function monteCarlo(req: EquityRequest, hooks: Hooks): EquityResult {
  const N = req.players.length;
  const samples = Math.max(100, Math.floor(req.samples ?? 200000));
  const rng = mulberry32(req.seed ?? 12345);
  const dead = new Uint8Array(52);
  for (const c of [...req.board, ...(req.dead ?? [])]) dead[c] = 1;
  const samplers = req.players.map((p) => new Sampler(toWeights(p), dead));
  if (samplers.some((s) => s.total <= 0)) throw new EquityError('A range is empty after card removal');
  const share = new Float64Array(N), sumSq = new Float64Array(N), wins = new Float64Array(N), ties = new Float64Array(N);
  const comboSum = samplers.map(() => new Float64Array(NUM_COMBOS));
  const comboCnt = samplers.map(() => new Float64Array(NUM_COMBOS));
  const used = new Uint8Array(52);
  const deckBase: Card[] = [];
  for (let c = 0; c < 52; c++) if (!dead[c]) deckBase.push(c);
  const k = 5 - req.board.length;
  const board = new Array<Card>(5);
  for (let i = 0; i < req.board.length; i++) board[i] = req.board[i];
  const picks = new Int32Array(N);
  const sc = new Array<number>(N);
  let rejected = 0, attempts = 0, t = 0;
  const step = Math.max(1, Math.floor(samples / 100));
  while (t < samples) {
    attempts++;
    if (attempts > samples * 50 + 1000 && rejected / attempts > 0.98) throw new EquityError('Ranges are almost entirely incompatible (card collisions)');
    let ok = true;
    for (let p = 0; p < N && ok; p++) {
      const id = samplers[p].sample(rng);
      const a = COMBO_HI[id], b = COMBO_LO[id];
      if (used[a] || used[b]) ok = false;
      else { used[a] = 1; used[b] = 1; picks[p] = id; }
    }
    if (!ok) {
      rejected++;
      for (let p = 0; p < N; p++) { /* clear */ }
      used.fill(0);
      continue;
    }
    // deal runout by partial rejection from the deck
    for (let i = 0; i < k; i++) {
      let c: number;
      do { c = deckBase[(rng() * deckBase.length) | 0]; } while (used[c]);
      used[c] = 1;
      board[req.board.length + i] = c;
    }
    let best = -1, nb = 0;
    for (let p = 0; p < N; p++) {
      const id = picks[p];
      sc[p] = evaluateHand(COMBO_HI[id], COMBO_LO[id], board);
      if (sc[p] > best) { best = sc[p]; nb = 1; } else if (sc[p] === best) nb++;
    }
    for (let p = 0; p < N; p++) {
      const v = sc[p] === best ? 1 / nb : 0;
      share[p] += v; sumSq[p] += v * v;
      if (v === 1) wins[p]++; else if (v > 0) ties[p]++;
      comboSum[p][picks[p]] += v; comboCnt[p][picks[p]] += 1;
    }
    used.fill(0);
    t++;
    if (t % step === 0) {
      hooks.onProgress?.(t / samples);
      if (hooks.shouldCancel?.()) throw new EquityError('Cancelled');
    }
  }
  const equity = [...share].map((x) => x / t);
  const stderr = equity.map((m, p) => Math.sqrt(Math.max(0, sumSq[p] / t - m * m) / t));
  const perCombo = comboSum.map((s, p) => {
    const a = new Float64Array(NUM_COMBOS).fill(NaN);
    for (let i = 0; i < NUM_COMBOS; i++) if (comboCnt[p][i] > 0) a[i] = s[i] / comboCnt[p][i];
    return a;
  });
  return {
    method: 'montecarlo', equity, win: [...wins].map((x) => x / t), tie: [...ties].map((x) => x / t), perCombo,
    comboWeight: comboCnt, trials: t, stderr, rejectionRate: rejected / attempts,
    note: 'Monte Carlo estimate – results carry sampling error (± ~2 standard errors for a 95% interval).',
  };
}

// --------------------------------------------------------------------------
// Pot odds & simple EV helpers
// --------------------------------------------------------------------------
/** Required equity to call: call / (pot_before_call + call). pot includes opponent's bet. */
export function requiredEquity(potIncludingBet: number, toCall: number): number {
  if (toCall <= 0) return 0;
  return toCall / (potIncludingBet + toCall);
}

/** Pot odds as ratio "pot : call" (e.g. 3.33 means 3.33 : 1). */
/** Required equity when the pot pays rake: call ÷ (pot + call − rake). */
export function requiredEquityRaked(potIncludingBet: number, toCall: number, rake: number): number {
  if (toCall <= 0) return 0;
  return Math.min(1, toCall / Math.max(1e-9, potIncludingBet + toCall - rake));
}
export function potOddsRatio(potIncludingBet: number, toCall: number): number {
  return toCall > 0 ? potIncludingBet / toCall : Infinity;
}

/** EV of calling relative to folding: eq × (final pot − rake) − call. */
export function evCall(potIncludingBet: number, toCall: number, equity: number, rake = 0): number {
  return equity * (potIncludingBet + toCall - rake) - toCall;
}

/** Break-even fold frequency for a pure bluff: risk / (risk + reward). */
export function breakEvenFoldEquity(risk: number, reward: number): number {
  return risk / (risk + reward);
}

/** Simplified bluff EV assuming the bluff never wins when called. */
export function evBluff(foldFreq: number, potBeforeBluff: number, bluffSize: number): number {
  return foldFreq * potBeforeBluff - (1 - foldFreq) * bluffSize;
}
