/**
 * Game configuration and betting state engine.
 *
 * Pure functions: a GameState is produced by replaying actions from the
 * initial (blinds posted) state. Every action is validated for turn order
 * and legality (min bet, min raise, stack limits).
 */
export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export const STREETS: Street[] = ['preflop', 'flop', 'turn', 'river'];

export type TableSize = 2 | 6 | 8 | 9 | 10;
export const POSITIONS: Record<TableSize, string[]> = {
  2: ['BTN', 'BB'],
  6: ['LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  8: ['UTG', 'UTG+1', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  9: ['UTG', 'UTG+1', 'UTG+2', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  10: ['UTG', 'UTG+1', 'UTG+2', 'MP', 'LJ', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
};

export interface GameConfig {
  id: string;
  name: string;
  casino: string;
  gameType: 'NLHE';
  tableSize: TableSize;
  smallBlind: number;
  bigBlind: number;
  anteType: 'none' | 'each' | 'bigBlind';
  ante: number;
  /** straddle amount posted by the first player to act (0 = none) */
  straddle: number;
  rakePercent: number | null;
  rakeCap: number | null;
  /** fixed drop per hand (time/drop games); null = unknown */
  drop: number | null;
  rakeVerified: boolean;
  currency: string;
  defaultStack: number;
  notes: string;
  source: 'preset' | 'user';
}

export function baseConfig(partial: Partial<GameConfig> = {}): GameConfig {
  return {
    id: 'custom', name: 'Custom game', casino: '', gameType: 'NLHE', tableSize: 9, smallBlind: 1, bigBlind: 2,
    anteType: 'none', ante: 0, straddle: 0, rakePercent: null, rakeCap: null, drop: null, rakeVerified: false,
    currency: '$', defaultStack: 200, notes: '', source: 'user', ...partial,
  };
}

/**
 * Editable presets. Only blind levels are filled in. Rake/drop are left
 * EMPTY and unverified on purpose: enter the structure posted at your table.
 */
export const GAME_PRESETS: GameConfig[] = [
  baseConfig({ id: 'gardens-1-2', name: 'Gardens $1/$2 NLHE', casino: 'Gardens Casino', smallBlind: 1, bigBlind: 2, defaultStack: 300, source: 'preset', notes: 'Blinds only. Enter and verify rake/drop and max buy-in yourself.' }),
  baseConfig({ id: 'gardens-2-3', name: 'Gardens $2/$3 NLHE', casino: 'Gardens Casino', smallBlind: 2, bigBlind: 3, defaultStack: 500, source: 'preset', notes: 'Blinds only. Enter and verify rake/drop and max buy-in yourself.' }),
  baseConfig({ id: 'gardens-5-5', name: 'Gardens $5/$5 NLHE', casino: 'Gardens Casino', smallBlind: 5, bigBlind: 5, defaultStack: 1000, source: 'preset', notes: 'Blinds only. Enter and verify rake/drop and max buy-in yourself.' }),
  baseConfig({ id: 'commerce-1-3', name: 'Commerce $1/$3 NLHE', casino: 'Commerce Casino', smallBlind: 1, bigBlind: 3, defaultStack: 300, source: 'preset', notes: 'Example stake; verify the games actually spread. Rake/drop not filled in.' }),
  baseConfig({ id: 'commerce-2-5', name: 'Commerce $2/$5 NLHE', casino: 'Commerce Casino', smallBlind: 2, bigBlind: 5, defaultStack: 500, source: 'preset', notes: 'Example stake; verify the games actually spread. Rake/drop not filled in.' }),
  baseConfig({ id: 'generic-8max', name: '8-handed $1/$2', casino: '', tableSize: 8, smallBlind: 1, bigBlind: 2, defaultStack: 200, source: 'preset' }),
  baseConfig({ id: 'generic-hu', name: 'Heads-up $1/$2', casino: '', tableSize: 2, smallBlind: 1, bigBlind: 2, defaultStack: 200, source: 'preset' }),
  baseConfig({ id: 'generic-6max', name: '6-max $1/$2', casino: '', tableSize: 6, smallBlind: 1, bigBlind: 2, defaultStack: 200, source: 'preset' }),
];

export interface SeatSetup {
  position: string;
  name: string;
  stack: number;
  isHero: boolean;
  /** participates in the hand (others auto-fold when action reaches them) */
  inHand: boolean;
  profileId: string;
}

export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';

export interface BettingAction {
  position: string;
  type: ActionType;
  /** for bet/raise: the TOTAL amount the player has committed this street after the action ("raise to") */
  amount?: number;
}

export interface PlayerState {
  position: string;
  stack: number;       // behind
  committed: number;   // this street
  total: number;       // whole hand
  folded: boolean;
  allIn: boolean;
  acted: boolean;
  inHand: boolean;
  isHero: boolean;
}

export interface ResolvedAction {
  position: string;
  type: ActionType;
  /** chips added by this action */
  added: number;
  /** street commitment after the action */
  to: number;
  street: Street;
  potBefore: number;
  toCallBefore: number;
  /** effective kind for all-ins */
  effective: Exclude<ActionType, 'allin'>;
  isAllIn: boolean;
  /** size as a fraction of the pot (bets: amount/pot; raises: raise increment/(pot + call)) */
  sizePct: number | null;
  auto: boolean;
}

export interface GameState {
  config: GameConfig;
  street: Street;
  players: PlayerState[];
  board: number[];
  currentBet: number;
  lastRaiseSize: number;
  toAct: number | null;
  /** betting round finished; next event must be a board card (or hand is over) */
  roundComplete: boolean;
  handOver: boolean;
  pot: number;
  history: ResolvedAction[];
  streetStartPot: number;
  /** effective stack at street start between hero and the largest active opponent */
  raisesThisStreet: number;
}

export class GameError extends Error {}

export function preflopOrder(config: GameConfig): string[] {
  const pos = POSITIONS[config.tableSize];
  if (config.tableSize === 2) return ['BTN', 'BB'];
  if (config.straddle > 0) return [...pos.slice(1), pos[0]];
  return pos;
}
export function postflopOrder(config: GameConfig): string[] {
  const pos = POSITIONS[config.tableSize];
  if (config.tableSize === 2) return ['BB', 'BTN'];
  return ['SB', 'BB', ...pos.slice(0, -2)];
}

export function initialState(config: GameConfig, seats: SeatSetup[]): GameState {
  const positions = POSITIONS[config.tableSize];
  const players: PlayerState[] = positions.map((p) => {
    const s = seats.find((x) => x.position === p);
    return {
      position: p, stack: s ? s.stack : config.defaultStack, committed: 0, total: 0, folded: false, allIn: false,
      acted: false, inHand: s ? s.inHand : false, isHero: !!s?.isHero,
    };
  });
  const post = (pos: string, amt: number, live: boolean) => {
    const p = players.find((x) => x.position === pos);
    if (!p || amt <= 0) return;
    const a = Math.min(amt, p.stack);
    p.stack -= a;
    p.total += a;
    if (live) p.committed += a;
    if (p.stack === 0) p.allIn = true;
  };
  if (config.anteType === 'each' && config.ante > 0) for (const p of players) post(p.position, config.ante, false);
  if (config.anteType === 'bigBlind' && config.ante > 0) post('BB', config.ante, false);
  if (config.tableSize === 2) {
    post('BTN', config.smallBlind, true);
    post('BB', config.bigBlind, true);
  } else {
    post('SB', config.smallBlind, true);
    post('BB', config.bigBlind, true);
  }
  let currentBet = config.bigBlind, lastRaise = config.bigBlind;
  if (config.straddle > 0 && config.tableSize > 2) {
    post(POSITIONS[config.tableSize][0], config.straddle, true);
    currentBet = config.straddle;
    lastRaise = config.straddle - config.bigBlind > 0 ? config.straddle - config.bigBlind : config.bigBlind;
    lastRaise = Math.max(lastRaise, config.bigBlind);
  }
  const st: GameState = {
    config, street: 'preflop', players, board: [], currentBet, lastRaiseSize: lastRaise, toAct: null,
    roundComplete: false, handOver: false, pot: players.reduce((s, p) => s + p.total, 0), history: [],
    streetStartPot: 0, raisesThisStreet: 0,
  };
  st.streetStartPot = st.pot;
  st.toAct = firstToAct(st);
  return st;
}

function orderIdx(st: GameState): number[] {
  const order = st.street === 'preflop' ? preflopOrder(st.config) : postflopOrder(st.config);
  return order.map((p) => st.players.findIndex((x) => x.position === p));
}

function canAct(p: PlayerState) {
  return !p.folded && !p.allIn;
}

function firstToAct(st: GameState): number | null {
  for (const i of orderIdx(st)) if (canAct(st.players[i])) return i;
  return null;
}

function nextToAct(st: GameState, from: number): number | null {
  const ord = orderIdx(st);
  const k = ord.indexOf(from);
  for (let j = 1; j <= ord.length; j++) {
    const i = ord[(k + j) % ord.length];
    const p = st.players[i];
    if (!canAct(p)) continue;
    if (!p.acted || p.committed < st.currentBet) return i;
  }
  return null;
}

export function activePlayers(st: GameState): PlayerState[] {
  return st.players.filter((p) => !p.folded);
}

export function toCallFor(st: GameState, idx: number): number {
  const p = st.players[idx];
  return Math.max(0, Math.min(st.currentBet - p.committed, p.stack));
}

export interface LegalActions {
  position: string;
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number;
  canBet: boolean;
  canRaise: boolean;
  minBetOrRaiseTo: number;
  maxTo: number;
}

export function legalActions(st: GameState): LegalActions | null {
  if (st.toAct === null) return null;
  const p = st.players[st.toAct];
  const toCall = toCallFor(st, st.toAct);
  const maxTo = p.committed + p.stack;
  const facing = st.currentBet > p.committed;
  const othersCanAct = st.players.some((q, i) => i !== st.toAct && canAct(q));
  const minTo = facing || st.currentBet > 0 ? st.currentBet + st.lastRaiseSize : st.config.bigBlind;
  return {
    position: p.position,
    canFold: facing,
    canCheck: !facing,
    canCall: facing,
    callAmount: toCall,
    canBet: st.currentBet === 0 && p.stack > 0,
    canRaise: st.currentBet > 0 && maxTo > st.currentBet && othersCanAct && (!p.acted || p.committed < st.currentBet),
    minBetOrRaiseTo: Math.min(minTo, maxTo),
    maxTo,
  };
}

/** Apply a validated action. Returns a NEW state. Throws GameError if illegal. */
export function applyAction(prev: GameState, action: BettingAction, auto = false): GameState {
  if (prev.handOver) throw new GameError('The hand is over');
  if (prev.roundComplete) throw new GameError('Betting round complete: deal the next street first');
  if (prev.toAct === null) throw new GameError('Nobody is to act');
  const st: GameState = structuredClone(prev);
  const idx = st.toAct!;
  const p = st.players[idx];
  if (p.position !== action.position) throw new GameError(`It is ${p.position}'s turn, not ${action.position}'s`);
  const la = legalActions(st)!;
  const potBefore = st.pot;
  const toCallBefore = la.callAmount;
  let type = action.type;
  let effective: ResolvedAction['effective'];
  let to = p.committed;
  if (type === 'allin') {
    to = p.committed + p.stack;
    if (to <= st.currentBet) effective = st.currentBet > p.committed ? 'call' : 'check';
    else effective = st.currentBet === 0 ? 'bet' : 'raise';
  } else effective = type;
  switch (type) {
    case 'fold':
      if (!la.canFold) throw new GameError('Cannot fold when checking is available');
      p.folded = true;
      break;
    case 'check':
      if (!la.canCheck) throw new GameError('Cannot check facing a bet');
      break;
    case 'call':
      if (!la.canCall) throw new GameError('Nothing to call');
      to = p.committed + la.callAmount;
      break;
    case 'bet':
      if (!la.canBet) throw new GameError('Cannot bet: there is already a bet (use raise)');
      to = action.amount ?? NaN;
      if (!(to > 0)) throw new GameError('Bet amount required');
      if (to > la.maxTo + 1e-9) throw new GameError('Bet exceeds stack');
      if (to < la.minBetOrRaiseTo - 1e-9 && to < la.maxTo) throw new GameError(`Minimum bet is ${la.minBetOrRaiseTo}`);
      break;
    case 'raise':
      if (!la.canRaise) throw new GameError('Raising is not allowed here');
      to = action.amount ?? NaN;
      if (!(to > st.currentBet)) throw new GameError('Raise must exceed the current bet');
      if (to > la.maxTo + 1e-9) throw new GameError('Raise exceeds stack');
      if (to < la.minBetOrRaiseTo - 1e-9 && to < la.maxTo) throw new GameError(`Minimum raise is to ${la.minBetOrRaiseTo}`);
      break;
    case 'allin':
      if (p.stack <= 0) throw new GameError('Player has no chips behind');
      break;
  }
  const added = Math.max(0, to - p.committed);
  if (type !== 'fold' && type !== 'check') {
    p.stack -= added;
    p.committed = to;
    p.total += added;
    if (p.stack <= 1e-9) { p.stack = 0; p.allIn = true; }
  }
  let sizePct: number | null = null;
  if (effective === 'bet') sizePct = potBefore > 0 ? added / potBefore : null;
  if (effective === 'raise') {
    const callPart = Math.max(0, st.currentBet - (to - added));
    sizePct = (added - callPart) / (potBefore + callPart);
  }
  if (to > st.currentBet) {
    const inc = to - st.currentBet;
    // full raise reopens action; short all-in does not change min-raise size
    if (inc >= st.lastRaiseSize) {
      st.lastRaiseSize = inc;
      for (const q of st.players) if (q !== p) q.acted = false;
    }
    st.currentBet = to;
    st.raisesThisStreet++;
  }
  p.acted = true;
  st.pot = st.players.reduce((s, q) => s + q.total, 0);
  st.history.push({
    position: p.position, type: action.type, added, to, street: st.street, potBefore, toCallBefore, effective,
    isAllIn: p.allIn && added > 0, sizePct, auto,
  });
  const alive = activePlayers(st);
  if (alive.length <= 1) {
    st.handOver = true;
    st.toAct = null;
    return st;
  }
  const nxt = nextToAct(st, idx);
  if (nxt === null) {
    st.toAct = null;
    if (st.street === 'river') st.handOver = true;
    else st.roundComplete = true;
  } else st.toAct = nxt;
  return st;
}

/** Deal the next street's card(s). Board validity (duplicates) is checked by the session layer. */
export function dealStreet(prev: GameState, cards: number[]): GameState {
  if (prev.handOver) throw new GameError('The hand is over');
  if (!prev.roundComplete) throw new GameError('Betting round is not complete');
  const st: GameState = structuredClone(prev);
  const need = st.street === 'preflop' ? 3 : 1;
  if (cards.length !== need) throw new GameError(`Expected ${need} card(s) for the ${st.street === 'preflop' ? 'flop' : st.street === 'flop' ? 'turn' : 'river'}`);
  st.board = [...st.board, ...cards];
  st.street = st.street === 'preflop' ? 'flop' : st.street === 'flop' ? 'turn' : 'river';
  for (const p of st.players) { p.committed = 0; p.acted = false; }
  st.currentBet = 0;
  st.lastRaiseSize = st.config.bigBlind;
  st.raisesThisStreet = 0;
  st.roundComplete = false;
  st.streetStartPot = st.pot;
  const canActCount = st.players.filter(canAct).length;
  if (canActCount <= 1) {
    // everyone (or all but one) all-in: no betting, board just runs out
    st.toAct = null;
    if (st.street === 'river') st.handOver = true;
    else st.roundComplete = true;
  } else st.toAct = firstToAct(st);
  return st;
}

/** Effective stack (behind) between a player and the deepest other live player. */
export function effectiveStack(st: GameState, idx: number): number {
  const me = st.players[idx];
  let best = 0;
  st.players.forEach((q, i) => { if (i !== idx && !q.folded) best = Math.max(best, q.stack + q.committed); });
  return Math.min(me.stack + me.committed, best);
}

export function sprAtStreetStart(st: GameState, idx: number): number {
  const eff = effectiveStack(st, idx);
  return st.streetStartPot > 0 ? eff / st.streetStartPot : Infinity;
}

export interface SidePot { amount: number; eligible: string[] }
export function sidePots(st: GameState): SidePot[] {
  const contrib = st.players.map((p) => ({ pos: p.position, amt: p.total, folded: p.folded }));
  const levels = [...new Set(contrib.filter((c) => !c.folded && c.amt > 0).map((c) => c.amt))].sort((a, b) => a - b);
  const pots: SidePot[] = [];
  let prev = 0;
  for (const lv of levels) {
    let amount = 0;
    for (const c of contrib) amount += Math.max(0, Math.min(c.amt, lv) - prev);
    const eligible = contrib.filter((c) => !c.folded && c.amt >= lv).map((c) => c.pos);
    if (amount > 0) pots.push({ amount, eligible });
    prev = lv;
  }
  // chips from folded players above the highest live level go to the last pot
  const leftover = contrib.reduce((s, c) => s + Math.max(0, c.amt - prev), 0);
  if (leftover > 0 && pots.length) pots[pots.length - 1].amount += leftover;
  return pots;
}

/** Rake estimate for a final pot using the user-entered structure (0 if unknown):
 *  percent of the pot up to the cap, plus the fixed drop. No flop, no rake / drop (assumption). */
export function rakeFor(config: GameConfig, finalPot: number, sawFlop = true): number {
  if (!sawFlop || finalPot <= 0) return 0;
  let r = 0;
  if (config.rakePercent !== null && config.rakePercent > 0) {
    r = finalPot * (config.rakePercent / 100);
    if (config.rakeCap !== null && config.rakeCap > 0) r = Math.min(r, config.rakeCap);
  }
  if (config.drop !== null && config.drop > 0) r += config.drop;
  return Math.min(r, finalPot);
}

/** Typical flop pot used to measure how much the rake costs a calling hand (single-raised pot, heads-up-ish). */
export const RAKE_REF_POT_BB = 15;
export interface RakeImpact {
  /** rake + drop taken from a typical RAKE_REF_POT_BB flop pot, as a fraction of that pot */
  frac: number;
  /** the same in big blinds */
  bb: number;
  /** multiplier for calling / limping widths (1 = no rake) */
  callFactor: number;
  /** short human description, '' when there is no rake */
  text: string;
}
/** How hard the entered rake bites: rake on a typical flop pot, and the resulting calling-range multiplier. */
export function rakeImpact(config: GameConfig): RakeImpact {
  const bb = config.bigBlind || 1;
  const pot = RAKE_REF_POT_BB * bb;
  const r = rakeFor(config, pot);
  const frac = pot > 0 ? r / pot : 0;
  const callFactor = Math.max(0.55, Math.min(1, 1 - 2 * frac));
  const parts: string[] = [];
  if (config.rakePercent) parts.push(`${config.rakePercent}%${config.rakeCap ? ` up to ${config.rakeCap}` : ''}`);
  if (config.drop) parts.push(`${config.drop} drop`);
  const text = r > 0 ? `Rake ${parts.join(' + ')}: about ${(r / bb).toFixed(2)} BB (${(frac * 100).toFixed(1)}%) of a typical ${RAKE_REF_POT_BB} BB flop pot` : '';
  return { frac, bb: r / bb, callFactor, text };
}
