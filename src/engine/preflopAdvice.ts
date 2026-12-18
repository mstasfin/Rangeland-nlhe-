/**
 * Rule-of-thumb preflop recommendations for one seat and situation, built only
 * from the hands in that seat's STARTING range (with their exact weights) and
 * adjusted to the opponent's profile, position and stack depth.
 * General study heuristics, written out so they can be checked; NOT a solver.
 */
import { CLASS_COMBOS, CLASS_NAMES, NUM_COMBOS, classKind } from './combos';
import { CLASS_ORDER, RFI_BASE } from './preflop';
import type { TableSize } from './game';
import { PlayerProfile, stat } from './profiles';
import { ChartAction, ChartNode, NODE_LABEL, nodeActions } from './preflopCharts';
import { rangeToNotation } from './parser';

export interface AdviceLine { action: ChartAction | 'fold'; label: string; role: string; weights: Float64Array; combos: number; notation: string }
export interface Advice { title: string; lines: AdviceLine[]; comments: string[]; suggestion: Partial<Record<ChartAction, Float64Array>> }
export interface AdviceInput {
  node: ChartNode; position: string; positions: string[]; tableSize: TableSize; vs: string;
  /** the seat's starting range (weights), all ones when none was set */
  start: Float64Array;
  /** profile of the player this seat is up against (the raiser / limper), if known */
  opp: PlayerProfile | null;
  effBB: number;
}

const cls = (n: string) => CLASS_NAMES.indexOf(n);

function seatGroup(pos: string, positions: string[]): 'early' | 'middle' | 'late' | 'blind' {
  if (pos === 'SB' || pos === 'BB') return 'blind';
  if (pos === 'BTN' || pos === 'CO') return 'late';
  const nonBlind = positions.filter((p) => p !== 'SB' && p !== 'BB');
  const i = nonBlind.indexOf(pos);
  return i < nonBlind.length / 2 - 1 ? 'early' : 'middle';
}

export function preflopAdvice(inp: AdviceInput): Advice {
  const { node, position, positions, start, opp } = inp;
  const startW = (c: number) => CLASS_COMBOS[c].reduce((t, id) => t + start[id], 0);
  const inStart = CLASS_ORDER.filter((c) => startW(c) > 0);
  const used = new Set<number>();
  const comments: string[] = [];
  const me = seatGroup(position, positions);
  const them = inp.vs !== 'any' ? seatGroup(inp.vs, positions) : 'middle';
  const deep = inp.effBB >= 150, short = inp.effBB <= 40;

  // opponent read
  const pfr = opp ? stat(opp, 'pfr') : 0.14;
  const vpip = opp ? stat(opp, 'vpip') : 0.28;
  const callT = opp?.tendencies.calling ?? 0.5;
  const aggro = opp ? (stat(opp, 'threeBet') + pfr) / 0.19 : 1; // 1 = average
  const nit = vpip <= 0.18 && pfr <= 0.12;
  const station = callT >= 0.7;
  const loose = vpip >= 0.35;
  const oppTxt = opp ? `${opp.name} (VPIP ${(vpip * 100).toFixed(0)}%, PFR ${(pfr * 100).toFixed(0)}%)` : 'an unknown player';

  /** the band of the playability order that holds `width` of ALL hands (after the bands already taken),
   *  kept only where it meets the starting range: a narrow starting range shrinks a band, it never pulls weaker hands into it */
  const take = (width: number, filter: (c: number) => boolean = () => true) => {
    const out: number[] = [];
    let acc = 0;
    for (const c of CLASS_ORDER) {
      if (acc >= width * NUM_COMBOS - 1e-9) break;
      if (used.has(c) || !filter(c)) continue;
      used.add(c); acc += CLASS_COMBOS[c].length;
      if (startW(c) > 0) out.push(c);
    }
    return out;
  };
  /** like take, but for the very top of the range (4-bets, 5-bets, traps), in the usual premium order */
  const PREMIUM = ['AA', 'KK', 'QQ', 'AKs', 'AKo', 'JJ', 'AQs', 'TT', 'AQo', 'KQs', 'AJs', '99', 'KQo', 'ATs', 'KJs', '88', 'AJo', 'QJs', 'KTs', 'ATo', '77', 'KJo', 'QTs', 'JTs'].map(cls);
  const premium = (width: number) => {
    const out: number[] = [];
    let acc = 0;
    for (const c of PREMIUM) {
      if (acc >= width * NUM_COMBOS - 1e-9) break;
      if (used.has(c)) continue;
      used.add(c); acc += CLASS_COMBOS[c].length;
      if (startW(c) > 0) out.push(c);
    }
    return out;
  };
  const bluffs = (width: number) => {
    const pref = ['A5s', 'A4s', 'A3s', 'A2s', 'K9s', 'A9s', 'A8s', 'A7s', 'A6s', 'K8s', 'Q9s', 'J9s', 'T8s', '76s', '65s', '54s', '87s', '98s', 'K7s', 'K6s', 'K5s'].map(cls);
    const out: number[] = [];
    let acc = 0;
    for (const c of pref) {
      if (acc >= width * NUM_COMBOS - 1e-9) break;
      if (used.has(c) || startW(c) <= 0) continue;
      out.push(c); used.add(c); acc += startW(c);
    }
    return out;
  };
  const speculative = (c: number) => classKind(c) === 'pair' || classKind(c) === 'suited';
  const acts = nodeActions(node, position);
  const labelOf = (a: ChartAction | 'fold') => acts.find((x) => x.action === a)?.label ?? a;
  const lines: AdviceLine[] = [];
  const add = (action: ChartAction | 'fold', role: string, classes: number[]) => {
    if (action !== 'fold' && !classes.length) return;
    const w = new Float64Array(NUM_COMBOS);
    for (const c of classes) for (const id of CLASS_COMBOS[c]) w[id] = start[id];
    lines.push({ action, label: labelOf(action), role, weights: w, combos: classes.reduce((t, c) => t + startW(c), 0), notation: rangeToNotation(w) });
  };

  const hasPremium = ['AA', 'KK', 'QQ', 'AKs', 'AKo'].some((n) => startW(cls(n)) > 0);
  switch (node) {
    case 'unopened': {
      const rfi = (RFI_BASE[inp.tableSize]?.[position] ?? 0.2) * (short ? 0.9 : 1);
      add('raise', 'open raise', take(rfi));
      if (position === 'SB') add('limp', 'complete (mixed strategy)', take(0.12, speculative));
      comments.push(`Raise-or-fold first in from ${position}: about ${(rfi * 100).toFixed(0)}% of all hands at ${inp.tableSize}-handed (illustrative width), taken from the top of your starting range.`);
      comments.push(position === 'SB' ? 'From the SB a limping range is reasonable against a passive BB; against an aggressive BB raise or fold.' : 'Open-limping is usually weaker than raising: you give the blinds a free look and cannot win the pot preflop. Keep a limp only as a deliberate exploit at very passive tables.');
      if (me === 'early') comments.push('Early position: many players still to act, so open tight and value-heavy; suited aces and suited broadways play better than offsuit hands.');
      if (me === 'late') comments.push('Late position: open wide, especially when the blinds fold too much or play passively after the flop.');
      break;
    }
    case 'vsLimp': {
      const rfi = RFI_BASE[inp.tableSize]?.[position] ?? 0.2;
      const iso = position === 'BB' ? 0.12 : rfi * (loose ? 0.85 : 0.7);
      add('raise', 'iso-raise (value + playable)', take(iso));
      if (position === 'BB') { add('check', 'check option', take(1)); comments.push('BB: raise your value hands and the hands that play well heads-up; check the rest — you are already in.'); }
      else add('limp', 'overlimp (implied odds)', take(0.08, speculative));
      comments.push(`Iso-raise bigger than an open (about 3 BB + 1 BB per limper) to play heads-up in position. Against ${oppTxt}${loose || station ? ' — a loose/sticky limper — widen value iso-raises and cut bluffs; they call too much.' : '.'}`);
      if (position !== 'BB') comments.push('Overlimp only hands that win big when they hit (small pairs, suited connectors, suited aces) and when the players behind are passive.');
      break;
    }
    case 'vsOpen':
    case 'vsOpenCall': {
      const squeeze = node === 'vsOpenCall';
      let val = { early: 0.025, middle: 0.033, late: 0.05, blind: 0.06 }[them] * (me === 'blind' ? 1.15 : 1);
      let bl = val * (them === 'late' || them === 'blind' ? 0.6 : 0.3);
      let call = me === 'blind' ? (position === 'BB' ? 0.22 : 0.035) : them === 'early' ? 0.06 : 0.09;
      if (nit) { val *= 0.75; bl *= 0.5; call *= 0.8; comments.push(`${oppTxt} opens tight: 3-bet mostly for value (QQ+, AK) and flat fewer marginal hands; their range dominates offsuit broadways.`); }
      if (loose || aggro > 1.4) { val *= 1.3; bl *= 1.2; comments.push(`${oppTxt} opens wide: widen value 3-bets (TT+, AQ+, AJs, KQs) and punish with some suited-ace bluffs.`); }
      if (station) { bl *= 0.3; val *= 1.15; comments.push(`${oppTxt} calls too much: 3-bet a wider, linear value range and drop the bluffs — they will not fold.`); }
      if (squeeze) { val *= 0.9; bl *= 0.5; call *= 0.75; }
      if (short) { call *= 0.5; comments.push(`Short stacks (${inp.effBB.toFixed(0)} BB): 3-bet/jam or fold; flatting loses value without implied odds.`); }
      if (deep) { call *= 1.2; comments.push(`Deep stacks (${inp.effBB.toFixed(0)} BB): pairs and suited connectors gain implied odds as calls; be careful with dominated offsuit hands.`); }
      if (inp.vs !== 'any') comments.push({
        early: `${inp.vs} opens from early position — the strongest opening range at the table. Tighten: 3-bet mostly for value, flat pairs and suited broadways, fold offsuit hands like KJo/QJo/ATo that are dominated.`,
        middle: `${inp.vs} opens from middle position: a medium-strength range. A mix of value 3-bets and suited-ace bluffs works; flat hands that play well in position.`,
        late: `${inp.vs} opens from late position — a wide, steal-heavy range. 3-bet more (value and bluffs), and widen defence with suited hands and broadways.`,
        blind: `${inp.vs} opens from the small blind: the widest, weakest range, out of position for the whole hand. Raise aggressively and defend wide.`,
      }[them]);
      else comments.push('Pick a specific opener (the "vs" box) for advice tailored to that seat and its player profile.');
      if (opp && !nit && !loose && !station && aggro <= 1.4) comments.push(`${oppTxt} plays a fairly standard game: stay close to the baseline widths shown.`);
      if (!squeeze && me !== 'blind' && inp.vs !== 'any') comments.push(`You will be in position against ${inp.vs} after a call, which is why the flatting range here is wider than from the blinds.`);
      add('raise', squeeze ? 'squeeze for value' : '3-bet for value', premium(val));
      add('raise', squeeze ? 'squeeze as a bluff (blockers)' : '3-bet as a bluff (blockers, playability)', bluffs(bl));
      add('call', squeeze ? 'overcall (implied odds)' : position === 'BB' ? 'defend (pot odds)' : 'flat call', take(call, squeeze ? speculative : undefined));
      if (position === 'SB') comments.push('SB: prefer 3-bet or fold — flatting out of position with the BB still to act is the weakest option.');
      if (position === 'BB') comments.push('BB: you close the action and get a discount, so defend widely; 3-bet a linear value range against late opens.');
      if (squeeze) comments.push('Squeeze larger than a normal 3-bet (about +1 open size per caller). The caller usually has a capped range, so value squeezes get paid and bluffs have fold equity.');
      if (!hasPremium) comments.push(`Your starting range for ${position} has no AA/KK/QQ/AK: it is capped, so 3-bet bluffs are less credible and the best plan is calling with the strong part and folding the rest.`);
      break;
    }
    case 'vs3bet': {
      let val = 0.02, bl = 0.006, call = 0.05;
      if (nit) { val *= 0.7; bl *= 0.3; comments.push(`${oppTxt} 3-bets tight: 4-bet only QQ+/AK for value and fold more; call with pairs and suited broadways in position.`); }
      if (loose || aggro > 1.4) { val *= 1.4; bl *= 1.4; call *= 1.15; comments.push(`${oppTxt} 3-bets light: 4-bet wider for value (JJ+, AQs+) and call more in position.`); }
      if (station) { bl = 0; comments.push(`${oppTxt} rarely folds: no 4-bet bluffs.`); }
      if (short) { call *= 0.4; comments.push('Short stacks: 4-bet means all-in; call less.'); }
      add('raise', '4-bet for value', premium(val));
      add('raise', '4-bet bluff (ace blocker)', bluffs(bl));
      add('call', 'call the 3-bet (in position preferred)', take(call));
      comments.push('Out of position, call less and 4-bet or fold more; in position, flat with hands that play well (pairs, suited broadways, suited aces).');
      break;
    }
    case 'vs4bet': {
      let jam = 0.02, call = deep ? 0.012 : 0.006;
      if (loose || aggro > 1.4) { jam *= 1.4; comments.push(`${oppTxt} 4-bets light: 5-bet/jam QQ+ and AK.`); }
      if (nit) { jam *= 0.7; comments.push(`${oppTxt} 4-bets only the nuts: AA/KK, sometimes QQ/AK — fold the rest.`); }
      add('raise', '5-bet / jam', premium(jam));
      add('call', 'call the 4-bet', take(call));
      comments.push('Facing a 4-bet, ranges are very narrow: stacks usually go in with KK+/AK; calling is mostly for deep stacks with hands that play post-flop.');
      break;
    }
    case 'limpVsRaise': {
      add('raise', 'limp-reraise (trap)', premium(0.015));
      add('call', 'limp-call (set-mine / suited)', take(0.08, speculative));
      comments.push('Limp-reraise only with the very top (AA/KK) and only if you limped on purpose to trap an aggressive raiser; otherwise limp-call hands with implied odds and fold the rest.');
      if (loose || aggro > 1.4) comments.push(`${oppTxt} raises limpers a lot: the trap works best against them.`);
      break;
    }
  }
  if (acts.some((a) => a.action === 'fold')) add('fold', 'fold', inStart.filter((c) => !used.has(c)));
  const suggestion: Partial<Record<ChartAction, Float64Array>> = {};
  for (const l of lines) if (l.action !== 'fold') {
    const a = suggestion[l.action] ?? (suggestion[l.action] = new Float64Array(NUM_COMBOS));
    for (let i = 0; i < NUM_COMBOS; i++) if (l.weights[i] > 0) a[i] = 1;
  }
  comments.push('These are general rules of thumb from your starting range, the opponent profile, position and stack depth — illustrative study heuristics, not solver output.');
  return { title: `${position}, ${NODE_LABEL[node].toLowerCase()}${inp.vs !== 'any' ? ` vs ${inp.vs}` : ''}`, lines, comments, suggestion };
}
