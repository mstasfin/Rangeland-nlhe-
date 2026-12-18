/**
 * Hand session + replay (event-sourced).
 *
 * The recorded event list is the single source of truth. `replay` rebuilds
 * the game state and every player's range from scratch, producing one
 * independent snapshot per event. Editing, inserting or removing an earlier
 * event therefore automatically recalculates all later states.
 */
import { Card, assertUniqueCards, cardToPretty, findDuplicate } from './cards';
import { NUM_COMBOS, COMBO_HI, COMBO_LO, comboToPretty } from './combos';
import { Weights, fullRange, multiply, possibleMask, effectiveWeights, clampWeight } from './range';
import { parseRange } from './parser';
import {
  GameConfig, SeatSetup, GameState, initialState, applyAction, dealStreet, ActionType, legalActions,
  ResolvedAction, effectiveStack, sprAtStreetStart, Street, rakeImpact,
} from './game';
import { PlayerProfile, makeProfileFromTemplate, EstimateLevel } from './profiles';
import { preflopSpot, chartActionOf, findChart, chartFactor, nodeActions, NODE_LABEL, type PreflopChart } from './preflopCharts';
import { classifyPreflopAction, preflopActionFactor, PreflopScenario, SCENARIO_LABELS } from './preflop';
import { ActionModel, autoPostflopModel, evaluateModel, PostflopKind, PostflopLabel } from './actions';
import { classifyRange, BucketAssignment, BucketThresholds, DEFAULT_THRESHOLDS, Bucket } from './buckets';

export const SCHEMA_VERSION = 1;

export type HandEvent =
  | { id: string; kind: 'action'; position: string; type: ActionType; amount?: number; model?: ActionModel | null; preflopNotation?: string | null; note?: string }
  | { id: string; kind: 'board'; cards: Card[]; note?: string }
  | { id: string; kind: 'rangeEdit'; position: string; factor: [number, number][]; reason: string; note?: string }
  | { id: string; kind: 'setRange'; position: string; notation: string; reason: string; note?: string };

export interface HandLine { id: string; name: string; events: HandEvent[] }

export interface HandSession {
  schemaVersion: number;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  config: GameConfig;
  seats: SeatSetup[];
  heroCards: Card[];
  deadCards: Card[];
  mode: 'actual' | 'range';
  lines: HandLine[];
  activeLine: string;
  bucketOverrides: Record<string, Record<number, Bucket>>;
  /** optional starting range per position (notation); default = all hands */
  startingRanges: Record<string, string>;
  /** the user's preflop charts (seat × situation), used in place of the profile model when present */
  preflopCharts?: PreflopChart[];
  /** false = ignore the charts (profile model only) */
  useCharts?: boolean;
  level: EstimateLevel;
  notes: string;
  tags: string[];
  isDemo?: boolean;
}

export interface ReplayOptions {
  profiles: Record<string, PlayerProfile>;
  thresholds?: BucketThresholds;
  /** minimum P(action) in auto postflop models (soft elimination) */
  floor?: number;
  /** minimum P(action) for preflop model (0 = hard elimination outside the modelled range) */
  preflopFloor?: number;
  /** skip bucket classification for performance (preflop-only uses) */
}

export interface RangeChange {
  position: string;
  factor: Weights;
  ruleIdx?: Int16Array;
  ruleLabels?: string[];
  kind: 'preflop' | 'postflop' | 'edit' | 'set';
  label: string;
  assumptions: string[];
  scenario?: PreflopScenario;
  model?: ActionModel;
  /** the change came from the user's preflop chart */
  fromChart?: boolean;
}

export interface Snapshot {
  index: number;
  event: HandEvent | null;
  game: GameState;
  ranges: Record<string, Weights>;
  folded: Record<string, boolean>;
  board: Card[];
  label: string;
  street: Street;
  changes: RangeChange[];
  labels: PostflopLabel[];
}

export interface ReplayResult { snapshots: Snapshot[]; error: { index: number; message: string } | null }

export function activeEvents(s: HandSession): HandEvent[] {
  return (s.lines.find((l) => l.id === s.activeLine) ?? s.lines[0]).events;
}

/** Cards that are physically unavailable to a given player's range. */
export function knownCardsFor(s: HandSession, board: Card[], position: string): Card[] {
  const seat = s.seats.find((x) => x.position === position);
  const cards = [...board, ...s.deadCards];
  if (s.mode === 'actual' && !seat?.isHero) cards.push(...s.heroCards);
  return cards;
}

export function maskFor(s: HandSession, board: Card[], position: string): Uint8Array {
  return possibleMask(knownCardsFor(s, board, position));
}

export function validateSessionCards(s: HandSession, board: Card[]): string | null {
  const all = [...board, ...s.deadCards, ...(s.mode === 'actual' ? s.heroCards : [])];
  const d = findDuplicate(all);
  return d === null ? null : `Duplicate card ${cardToPretty(d)}`;
}

function profileFor(s: HandSession, opts: ReplayOptions, position: string): PlayerProfile {
  const seat = s.seats.find((x) => x.position === position);
  return (seat && opts.profiles[seat.profileId]) || makeProfileFromTemplate('unknown');
}

function counterRange(snap: { ranges: Record<string, Weights>; folded: Record<string, boolean> }, s: HandSession, board: Card[], me: string): Weights | null {
  const others = Object.keys(snap.ranges).filter((p) => p !== me && !snap.folded[p]);
  if (!others.length) return null;
  const out = new Float64Array(NUM_COMBOS);
  for (const p of others) {
    const eff = effectiveWeights(snap.ranges[p], maskFor(s, board, p));
    let t = 0;
    for (let i = 0; i < NUM_COMBOS; i++) t += eff[i];
    if (t > 0) for (let i = 0; i < NUM_COMBOS; i++) out[i] += eff[i] / t;
  }
  return out;
}

/** Bucket assignments of a player's range at a snapshot (vs the other players' ranges). */
export function bucketsAt(s: HandSession, snap: Snapshot, position: string, opts: ReplayOptions): (BucketAssignment | null)[] | null {
  if (snap.board.length < 3) return null;
  const me = snap.game.players.findIndex((p) => p.position === position);
  const spr = me >= 0 ? sprAtStreetStart(snap.game, me) : 6;
  const others = Object.keys(snap.ranges).filter((p) => p !== position && !snap.folded[p]);
  const opp = others[0] ? profileFor(s, opts, others[0]) : null;
  return classifyRange(null, {
    board: snap.board,
    counterRange: counterRange(snap, s, snap.board, position),
    spr: Number.isFinite(spr) ? spr : 10,
    opponentCalling: opp?.tendencies.calling ?? 0.5,
    thresholds: opts.thresholds ?? DEFAULT_THRESHOLDS,
    overrides: s.bucketOverrides[position],
  });
}

function postflopLabels(st: GameState, act: ResolvedAction, history: ResolvedAction[]): PostflopLabel[] {
  const labels: PostflopLabel[] = [];
  const street = st.street;
  const streetIdx = ['preflop', 'flop', 'turn', 'river'].indexOf(street);
  const prevStreet = ['preflop', 'flop', 'turn', 'river'][streetIdx - 1];
  const before = history.filter((h) => !h.auto);
  const thisStreet = before.filter((h) => h.street === street);
  const lastAgg = (stName: string) => [...before.filter((h) => h.street === stName)].reverse().find((h) => h.effective === 'bet' || h.effective === 'raise')?.position ?? null;
  const prevAgg = lastAgg(prevStreet);
  const firstBet = !thisStreet.some((h) => h.effective === 'bet' || h.effective === 'raise');
  if (act.effective === 'bet' && firstBet) {
    if (prevAgg === act.position) labels.push('cbet');
    else if (prevAgg && prevAgg !== act.position && !thisStreet.some((h) => h.position === prevAgg)) labels.push('donk');
    else if (!prevAgg && streetIdx >= 2) {
      const pfAgg = lastAgg('preflop');
      if (pfAgg === act.position && streetIdx === 2) labels.push('delayedCbet');
      else labels.push('probe');
    } else labels.push('bet');
  } else if (act.effective === 'raise') {
    if (thisStreet.some((h) => h.position === act.position && h.effective === 'check')) labels.push('checkRaise');
    else labels.push('raise');
  } else labels.push(act.effective as PostflopLabel);
  if ((act.sizePct ?? 0) > 1.0001) labels.push('overbet');
  if (act.isAllIn) labels.push('allin');
  return labels;
}

export const LABEL_TEXT: Record<PostflopLabel, string> = {
  cbet: 'continuation bet', donk: 'donk bet', probe: 'probe bet', delayedCbet: 'delayed c-bet', checkRaise: 'check-raise',
  bet: 'bet', raise: 'raise', call: 'call', check: 'check', fold: 'fold', overbet: 'overbet', allin: 'all-in',
};

function money(x: number, cur: string) {
  return `${cur}${Number.isInteger(x) ? x : x.toFixed(2)}`;
}

export function replay(s: HandSession, opts: ReplayOptions): ReplayResult {
  const events = activeEvents(s);
  const snapshots: Snapshot[] = [];
  let game: GameState;
  const ranges: Record<string, Weights> = {};
  const folded: Record<string, boolean> = {};
  try {
    if (s.mode === 'actual') {
      if (s.heroCards.length !== 0 && s.heroCards.length !== 2) throw new Error('Hero needs exactly two cards (or none)');
    }
    assertUniqueCards([...s.deadCards, ...(s.mode === 'actual' ? s.heroCards : [])]);
    game = initialState(s.config, s.seats);
  } catch (e) {
    return { snapshots, error: { index: -1, message: (e as Error).message } };
  }
  for (const seat of s.seats) {
    if (!seat.inHand) continue;
    const start = s.startingRanges[seat.position];
    ranges[seat.position] = start ? parseRange(start) : fullRange();
    folded[seat.position] = false;
  }
  const push = (index: number, event: HandEvent | null, label: string, changes: RangeChange[], labels: PostflopLabel[] = []) => {
    const cp: Record<string, Weights> = {};
    for (const k of Object.keys(ranges)) cp[k] = new Float64Array(ranges[k]);
    snapshots.push({ index, event, game, ranges: cp, folded: { ...folded }, board: [...game.board], label, street: game.street, changes, labels });
  };
  push(-1, null, 'Hand start: blinds posted', []);
  const floor = opts.floor ?? 0.01;
  const preFloor = opts.preflopFloor ?? 0;
  const cur = s.config.currency;

  for (let idx = 0; idx < events.length; idx++) {
    const ev = events[idx];
    try {
      if (ev.kind === 'board') {
        const err = validateSessionCards(s, [...game.board, ...ev.cards]);
        if (err) throw new Error(err);
        // auto-fold non-participants still to act this street
        game = autoFolds(game);
        game = dealStreet(game, ev.cards);
        push(idx, ev, `${game.street[0].toUpperCase() + game.street.slice(1)}: ${ev.cards.map(cardToPretty).join(' ')}`, []);
        continue;
      }
      if (ev.kind === 'rangeEdit' || ev.kind === 'setRange') {
        if (!ranges[ev.position]) throw new Error(`${ev.position} is not in the hand`);
        const factor = new Float64Array(NUM_COMBOS).fill(1);
        if (ev.kind === 'rangeEdit') {
          for (const [i, f] of ev.factor) factor[i] = clampWeight(f);
          ranges[ev.position] = multiply(ranges[ev.position], factor);
        } else {
          const w = parseRange(ev.notation);
          for (let i = 0; i < NUM_COMBOS; i++) factor[i] = ranges[ev.position][i] > 0 ? w[i] / ranges[ev.position][i] : w[i];
          ranges[ev.position] = w;
        }
        push(idx, ev, `${ev.position}: ${ev.kind === 'rangeEdit' ? 'range edit' : 'range set'} — ${ev.reason}`, [
          { position: ev.position, factor, kind: ev.kind === 'rangeEdit' ? 'edit' : 'set', label: ev.reason, assumptions: [ev.reason] },
        ]);
        continue;
      }
      // action
      game = autoFolds(game, ev.position);
      const pIdx = game.players.findIndex((p) => p.position === ev.position);
      if (pIdx < 0) throw new Error(`Unknown position ${ev.position}`);
      if (!game.players[pIdx].inHand) throw new Error(`${ev.position} is not marked as in the hand`);
      const la = legalActions(game);
      const before = game;
      const historyBefore = game.history;
      game = applyAction(game, { position: ev.position, type: ev.type, amount: ev.amount });
      const act = game.history[game.history.length - 1];
      const changes: RangeChange[] = [];
      let labels: PostflopLabel[] = [];
      let label: string;
      const amt = act.added > 0 ? ` ${money(act.to, cur)}` : '';
      const sizeTxt = act.sizePct !== null ? ` (${(act.sizePct * 100).toFixed(0)}% pot)` : '';
      if (before.street === 'preflop') {
        const scenario = classifyPreflopAction(historyBefore, ev.position, act.effective);
        label = `Preflop: ${ev.position} ${act.type === 'allin' ? 'all-in' : act.effective}${amt} — ${SCENARIO_LABELS[scenario]}`;
        if (scenario !== 'fold' && ranges[ev.position]) {
          const bb = s.config.bigBlind;
          const eff = effectiveStack(before, pIdx) / bb;
          const callers = historyBefore.filter((h) => !h.auto && h.street === 'preflop' && h.effective === 'call').length;
          let factor: Weights, assumptions: string[];
          const spot = preflopSpot(historyBefore, ev.position);
          const ca = chartActionOf(spot.node, act.effective);
          const chart = s.useCharts !== false && ca ? findChart(s.preflopCharts ?? [], ev.position, spot.node, spot.vs) : null;
          const cf = chart && ca ? chartFactor(chart, ca) : null;
          let fromChart = false;
          if (ev.preflopNotation) {
            factor = parseRange(ev.preflopNotation);
            assumptions = [`User-specified P(action | hand): ${ev.preflopNotation}`];
          } else if (cf && chart && ca) {
            factor = cf;
            fromChart = true;
            const al = nodeActions(spot.node, ev.position).find((x) => x.action === ca)?.label ?? ca;
            assumptions = [`Your preflop chart: ${ev.position}, ${NODE_LABEL[spot.node].toLowerCase()}${chart.vs !== 'any' ? ` (vs ${chart.vs})` : spot.vs !== 'any' ? ` (vs any opener; here ${spot.vs})` : ''}.`, `P(${al} | combo) is taken from the chart; hands not marked for ${al} are out of this range.`];
          } else {
            const r = preflopActionFactor({
              tableSize: s.config.tableSize, position: ev.position, scenario, profile: profileFor(s, opts, ev.position),
              level: s.level, effStackBB: eff, facingSizeBB: before.currentBet / bb, callers,
              rakeFrac: rakeImpact(s.config).frac, current: effectiveWeights(ranges[ev.position], maskFor(s, before.board, ev.position)),
              straddled: s.config.straddle > 0,
            });
            factor = r.factor;
            assumptions = r.assumptions;
          }
          if (preFloor > 0) for (let i = 0; i < NUM_COMBOS; i++) factor[i] = Math.max(preFloor, factor[i]);
          ranges[ev.position] = multiply(ranges[ev.position], factor);
          if (!fromChart && !ev.preflopNotation && chart && ca) assumptions = [...assumptions, `Your preflop chart for ${ev.position} here has no hands marked for this action, so the profile model was used.`];
          changes.push({ position: ev.position, factor, kind: 'preflop', label: SCENARIO_LABELS[scenario], assumptions, scenario, fromChart });
        }
      } else {
        labels = postflopLabels(before, act, historyBefore);
        label = `${before.street[0].toUpperCase() + before.street.slice(1)}: ${ev.position} ${labels.map((l) => LABEL_TEXT[l]).join(', ')}${amt}${sizeTxt}`;
        if (act.effective !== 'fold') {
          const observed = act.effective as PostflopKind;
          const facing = (la?.callAmount ?? 0) > 0;
          const mask = maskFor(s, before.board, ev.position);
          const snapLike = { ranges, folded };
          const assignments = classifyRange(null, {
            board: before.board,
            counterRange: counterRange(snapLike, s, before.board, ev.position),
            spr: Math.max(0.1, sprAtStreetStart(before, pIdx)),
            opponentCalling: 0.5,
            thresholds: opts.thresholds ?? DEFAULT_THRESHOLDS,
            overrides: s.bucketOverrides[ev.position],
          });
          const sizeFraction = facing ? (la!.callAmount / Math.max(1e-9, before.pot)) : (act.sizePct ?? 0.5);
          const model = ev.model ?? autoPostflopModel({
            street: before.street, observed, facingBet: facing, sizeFraction, profile: profileFor(s, opts, ev.position),
            level: s.level, labels, weights: ranges[ev.position], mask, assignments, canRaise: !!la?.canRaise, floor,
          });
          if (ev.model && ev.model.observed !== observed) {
            throw new Error(`Custom model was built for "${ev.model.observed}" but the action is "${observed}"`);
          }
          const res = evaluateModel(model, { assignments, weights: ranges[ev.position], mask });
          ranges[ev.position] = multiply(ranges[ev.position], res.factor);
          changes.push({
            position: ev.position, factor: res.factor, ruleIdx: res.ruleIdx, ruleLabels: res.ruleLabels, kind: 'postflop',
            label: labels.map((l) => LABEL_TEXT[l]).join(', '), assumptions: model.description, model,
          });
        }
      }
      if (act.effective === 'fold') folded[ev.position] = true;
      push(idx, ev, label, changes, labels);
    } catch (e) {
      return { snapshots, error: { index: idx, message: (e as Error).message } };
    }
  }
  return { snapshots, error: null };
}

/** Fold players not in the hand while it is their turn (until `until` or a participant is to act). */
export function autoFolds(st: GameState, until?: string): GameState {
  let g = st;
  let guard = 0;
  while (g.toAct !== null && guard++ < 20) {
    const p = g.players[g.toAct];
    if (p.inHand || p.position === until) break;
    const la = legalActions(g)!;
    g = applyAction(g, { position: p.position, type: la.canFold ? 'fold' : 'check' }, true);
  }
  return g;
}

/** Legal actions for the next event, accounting for auto-folds. */
export function nextDecision(last: Snapshot) {
  const g = autoFolds(last.game);
  return { game: g, legal: legalActions(g) };
}

// ---------------------------------------------------------------------------
// Explanations
// ---------------------------------------------------------------------------
const pc = (x: number) => `${(x * 100).toFixed(x < 0.01 && x > 0 ? 2 : 1)}%`;

export function explainCombo(s: HandSession, snapshots: Snapshot[], upTo: number, position: string, combo: number): string[] {
  const lines: string[] = [];
  const name = comboToPretty(combo);
  const first = snapshots[0];
  if (!first) return lines;
  const start = s.startingRanges[position];
  let w = first.ranges[position]?.[combo] ?? 0;
  lines.push(`Start: ${name} begins with weight ${pc(w)}${start ? ' (custom starting range)' : ' (every hand possible)'}.`);
  const a = COMBO_HI[combo], b = COMBO_LO[combo];
  if (s.mode === 'actual' && !s.seats.find((x) => x.position === position)?.isHero) {
    for (const h of s.heroCards) if (h === a || h === b) lines.push(`Impossible: hero holds ${cardToPretty(h)}, so ${name} cannot be in ${position}'s hand (card removal, not a weight change).`);
  }
  for (const d of s.deadCards) if (d === a || d === b) lines.push(`Impossible: ${cardToPretty(d)} is a known exposed/dead card.`);
  for (let k = 1; k <= upTo && k < snapshots.length; k++) {
    const sn = snapshots[k];
    const ev = sn.event;
    if (ev?.kind === 'board') {
      for (const c of ev.cards) if (c === a || c === b) lines.push(`${sn.label}: the ${cardToPretty(c)} appeared on the board, so ${name} can no longer exist in ${position}'s range.`);
      continue;
    }
    for (const ch of sn.changes) {
      if (ch.position !== position) continue;
      const f = ch.factor[combo];
      const nw = ch.kind === 'set' ? sn.ranges[position][combo] : w * f;
      let why = '';
      if (ch.kind === 'postflop' && ch.ruleIdx) {
        const r = ch.ruleIdx[combo];
        why = r >= 0 ? ` (rule: ${ch.ruleLabels?.[r]})` : r === -2 ? ' (imported per-combo frequency)' : ' (default distribution)';
      }
      if (ch.kind === 'preflop') why = ` (${ch.label}; ${ch.assumptions[1] ?? ''})`;
      if (ch.kind === 'set') lines.push(`${sn.label}: weight set directly to ${pc(nw)}.`);
      else if (Math.abs(f - 1) < 1e-12) lines.push(`${sn.label}: P(action | ${name}) = 100%${why}; weight stays ${pc(w)}.`);
      else lines.push(`${sn.label}: before this action ${name} had weight ${pc(w)}. The model gives P(action | ${name}) = ${pc(f)}${why}. New weight = ${pc(w)} × ${pc(f)} = ${pc(nw)}.`);
      w = nw;
    }
  }
  return lines;
}
