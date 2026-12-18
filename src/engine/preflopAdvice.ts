/**
 * Rule-of-thumb preflop recommendations for one seat and situation, built only
 * from the hands in that seat's STARTING range (with their exact weights) and
 * adjusted to the opponent's profile, position and stack depth.
 * General study heuristics, written out so they can be checked; NOT a solver.
 */
import { CLASS_COMBOS, CLASS_NAMES, NUM_COMBOS, classKind } from './combos';
import { CLASS_ORDER, RFI_BASE } from './preflop';
import type { TableSize } from './game';
import { PlayerProfile, StatKey, TendencyKey, stat } from './profiles';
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
  /** rake + drop as a share of a typical flop pot (rakeImpact(config).frac); 0 / undefined = no rake */
  rakeFrac?: number;
  /** description of the rake for the comments */
  rakeText?: string;
}

const cls = (n: string) => CLASS_NAMES.indexOf(n);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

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

  // opponent read: each attribute relative to the Unknown baseline
  const BASE: Record<StatKey, number> = { vpip: 0.28, pfr: 0.14, threeBet: 0.05, limp: 0.1, coldCall: 0.1, squeeze: 0.03, flopCbet: 0.55, turnCbet: 0.45, riverBet: 0.35, checkRaise: 0.08, donk: 0.04, foldToCbet: 0.45 };
  const g = (k: StatKey) => (opp ? stat(opp, k) : BASE[k]);
  const rel = (k: StatKey) => clamp(g(k) / BASE[k], 0.3, 3);
  const t = (k: TendencyKey) => (opp ? opp.tendencies[k] ?? 0.5 : 0.5) - 0.5;
  const pfr = g('pfr'), vpip = g('vpip');
  const openW = rel('pfr'), tbW = rel('threeBet');
  const foldPost = g('foldToCbet') - 0.45, cbet = g('flopCbet') - 0.55;
  const calling = t('calling'), trap = t('slowplay'), commit = t('stackCommitment');
  const bluffy = (t('bluffing') + t('riverBluff')) / 2;
  const oppTxt = opp ? `${opp.name} (VPIP ${(vpip * 100).toFixed(0)}%, PFR ${(pfr * 100).toFixed(0)}%, 3-bet ${(g('threeBet') * 100).toFixed(0)}%)` : 'an unknown player';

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
  const pc = (x: number) => `${Math.round(x * 100)}%`;
  /** profile comments: only attributes that are clearly away from the Unknown baseline speak up */
  const read = (cond: boolean, text: string) => { if (opp && cond) reads.push(text); };
  const reads: string[] = [];
  const who = { unopened: 'the players left to act', vsLimp: 'the limper', vsOpen: 'the opener', vsOpenCall: 'the opener', vs3bet: 'the 3-bettor', vs4bet: 'the 4-bettor', limpVsRaise: 'the raiser' }[node];
  const rk = inp.rakeFrac && inp.rakeFrac > 0 ? inp.rakeFrac : 0;
  const callR = Math.max(0.55, Math.min(1, 1 - 2 * rk)); // calls / limps / overlimps
  const valR = 1 + rk; // with rake, prefer raising (3-bet / 4-bet) or folding over calling
  if (rk > 0) comments.push(`${inp.rakeText || `Rake ≈ ${(rk * 100).toFixed(1)}% of a typical flop pot`}. Calling and limping ranges shrink ×${callR.toFixed(2)} and value raises widen ×${valR.toFixed(2)}: rake is paid only when a flop is seen, so it punishes passive entries most — prefer 3-bet or fold over flatting, and drop the weakest speculative calls.`);
  if (opp) comments.push(`Opponent profile: ${oppTxt} is treated as ${who}. Every attribute below shifts the widths: change them to see how the plan moves.`);
  else comments.push(`No opponent profile: baseline widths against ${who} (an average player).`);
  /** postflop habits matter for every hand that sees a flop: which calling hands are good against them */
  const postflop = () => {
    read(g('turnCbet') >= 0.55, `Turn c-bet ${pc(g('turnCbet'))}: they double-barrel a lot — call preflop with hands that keep equity on the turn (pairs, suited, connected), not weak offsuit high cards.`);
    read(g('riverBet') >= 0.45, `River bet ${pc(g('riverBet'))}: three-street aggression — your calling hands need to bluff-catch rivers (blockers, strong top pairs).`);
    read(g('donk') >= 0.07, `Donk bet ${pc(g('donk'))}: they lead into the raiser — when you are the aggressor, raise their donks with value and strong draws.`);
    read(t('drawAggression') >= 0.15, `Draw aggression ${pc(t('drawAggression') + 0.5)}: they raise their draws — hands with blockers to flushes (Ax suited) and sets play well against them.`);
    read(t('thinValue') >= 0.15, `Thin value ${pc(t('thinValue') + 0.5)}: they bet medium hands for value — fold marginal bluff-catchers late, prefer calling hands with nut potential.`);
    read(t('thinValue') <= -0.15, `Thin value ${pc(t('thinValue') + 0.5)}: they only bet big hands for value — fold one-pair hands to big river bets.`);
    read(t('overbet') >= 0.2, `Overbetting ${pc(t('overbet') + 0.5)}: their overbets are polarised — keep calling hands with blockers to the nuts.`);
    read(t('sizingSensitivity') >= 0.15, `Sizing sensitivity ${pc(t('sizingSensitivity') + 0.5)}: they fold to big bets and call small ones — size up as a bluff, size down for value.`);
  };
  switch (node) {
    case 'unopened': {
      const lateish = me === 'late' || position === 'SB' ? 1 : 0.5;
      const adj = clamp(1 + lateish * ((0.28 - vpip) * 0.8 + (0.1 - g('coldCall')) * 0.8 - (rel('threeBet') - 1) * 0.12 + foldPost * 0.3 - calling * 0.15), 0.7, 1.35);
      const rfi = (RFI_BASE[inp.tableSize]?.[position] ?? 0.2) * (short ? 0.9 : 1) * adj;
      add('raise', 'open raise', take(rfi));
      if (position === 'SB') add('limp', 'complete (mixed strategy)', take(clamp(0.12 * (1 + (0.14 - pfr) * 3 + calling * 0.3) * callR, 0.02, 0.25), speculative));
      comments.push(`Raise-or-fold first in from ${position}: about ${pc(rfi)} of all hands at ${inp.tableSize}-handed (illustrative width${Math.abs(adj - 1) > 0.02 ? `, ${adj > 1 ? '+' : ''}${Math.round((adj - 1) * 100)}% for the profile` : ''}), taken from the top of your starting range.`);
      comments.push(position === 'SB' ? 'From the SB a limping range is reasonable against a passive BB; against an aggressive BB raise or fold.' : 'Open-limping is usually weaker than raising: you give the blinds a free look and cannot win the pot preflop. Keep a limp only as a deliberate exploit at very passive tables.');
      if (me === 'early') comments.push('Early position: many players still to act, so open tight and value-heavy; suited aces and suited broadways play better than offsuit hands.');
      if (me === 'late') comments.push('Late position: open wide, especially when the blinds fold too much or play passively after the flop.');
      read(vpip <= 0.2, `They play only ${pc(vpip)} of hands: steal wider, they fold the blinds too often.`);
      read(vpip >= 0.38, `They play ${pc(vpip)} of hands: expect callers — open fewer weak offsuit hands and more hands that make strong pairs.`);
      read(g('coldCall') >= 0.16, `Cold-call ${pc(g('coldCall'))}: they flat a lot, so you play multiway more often — value-heavy opens, size up a little.`);
      read(rel('threeBet') >= 1.6, `3-bet ${pc(g('threeBet'))}: they fight back. Open a bit tighter, and plan which opens continue (4-bet / call) before you raise.`);
      read(rel('threeBet') <= 0.6, `3-bet only ${pc(g('threeBet'))}: steal freely; when they do 3-bet, respect it.`);
      read(foldPost >= 0.1, `Fold to c-bet ${pc(g('foldToCbet'))}: opens that miss still win often with a c-bet — open wider in position.`);
      read(g('squeeze') >= 0.06, `Squeeze ${pc(g('squeeze'))}: when you open and get a caller, expect squeezes — open hands that can 4-bet or call a squeeze.`);
      break;
    }
    case 'vsLimp': {
      const rfi = RFI_BASE[inp.tableSize]?.[position] ?? 0.2;
      const adj = clamp(1 + (rel('limp') - 1) * 0.2 + foldPost * 0.6 - trap * 0.4 - calling * 0.3 + (vpip - 0.28) * 0.5, 0.6, 1.5);
      const iso = (position === 'BB' ? 0.12 : rfi * 0.7) * adj;
      add('raise', 'iso-raise (value + playable)', take(iso));
      if (position === 'BB') { add('check', 'check option', take(1)); comments.push('BB: raise your value hands and the hands that play well heads-up; check the rest — you are already in.'); }
      else add('limp', 'overlimp (implied odds)', take(clamp(0.08 * (1 + calling * 0.5 + (vpip - pfr - 0.14) * 1.2 - trap * 0.2) * callR, 0.02, 0.16), speculative));
      comments.push('Iso-raise bigger than an open (about 3 BB + 1 BB per limper) to play heads-up in position.');
      if (position !== 'BB') comments.push('Overlimp only hands that win big when they hit (small pairs, suited connectors, suited aces) and when the players behind are passive.');
      read(g('limp') >= 0.2, `Limps ${pc(g('limp'))} of hands: the limping range is weak and wide — iso-raise more hands for value.`);
      read(calling >= 0.15, `Calling tendency ${pc(calling + 0.5)}: they call iso-raises and c-bets too much — iso with hands that make top pair+, size up, few pure bluffs.`);
      read(trap >= 0.15, `Slow-playing ${pc(trap + 0.5)}: their limps can hide AA/KK (limp-reraise) — iso a bit tighter and avoid bloating pots with weak offsuit hands.`);
      read(foldPost >= 0.1, `Fold to c-bet ${pc(g('foldToCbet'))}: iso-raise wider and c-bet often — they give up when they miss.`);
      read(foldPost <= -0.12, `Fold to c-bet only ${pc(g('foldToCbet'))}: iso for value, then value-bet; don't c-bet air.`);
      read(g('checkRaise') >= 0.12, `Check-raise ${pc(g('checkRaise'))}: expect check-raises after you iso — prefer hands that can continue (pairs, suited, connected).`);
      break;
    }
    case 'vsOpen':
    case 'vsOpenCall': {
      const squeeze = node === 'vsOpenCall';
      let val = { early: 0.025, middle: 0.033, late: 0.05, blind: 0.06 }[them] * (me === 'blind' ? 1.15 : 1);
      let bl = val * (them === 'late' || them === 'blind' ? 0.6 : 0.3);
      let call = me === 'blind' ? (position === 'BB' ? 0.22 : 0.035) : them === 'early' ? 0.06 : 0.09;
      val *= clamp(Math.sqrt(openW) * (1 + commit * 0.4 + calling * 0.3), 0.6, 1.8);
      bl *= clamp(openW ** 0.6 * (1 - calling * 1.2) * (1 + foldPost * 0.8) * (1 - commit * 0.6) * (1 - trap * 0.3), 0, 2);
      call *= clamp(openW ** 0.3 * (1 + bluffy * 0.4) * (1 + cbet * 0.6) * (1 - (rel('checkRaise') - 1) * 0.1) * (1 - trap * 0.2), 0.5, 1.6);
      if (squeeze) { val *= 0.9; bl *= 0.5; call *= 0.75; }
      val *= valR; call *= callR;
      if (short) { call *= 0.5; comments.push(`Short stacks (${inp.effBB.toFixed(0)} BB): 3-bet/jam or fold; flatting loses value without implied odds.`); }
      if (deep) { call *= 1.2; comments.push(`Deep stacks (${inp.effBB.toFixed(0)} BB): pairs and suited connectors gain implied odds as calls; be careful with dominated offsuit hands.`); }
      if (inp.vs !== 'any') comments.push({
        early: `${inp.vs} opens from early position — the strongest opening range at the table. Tighten: 3-bet mostly for value, flat pairs and suited broadways, fold offsuit hands like KJo/QJo/ATo that are dominated.`,
        middle: `${inp.vs} opens from middle position: a medium-strength range. A mix of value 3-bets and suited-ace bluffs works; flat hands that play well in position.`,
        late: `${inp.vs} opens from late position — a wide, steal-heavy range. 3-bet more (value and bluffs), and widen defence with suited hands and broadways.`,
        blind: `${inp.vs} opens from the small blind: the widest, weakest range, out of position for the whole hand. Raise aggressively and defend wide.`,
      }[them]);
      else comments.push('Pick a specific opener (the "vs" box) for advice tailored to that seat.');
      if (!squeeze && me !== 'blind' && inp.vs !== 'any') comments.push(`You will be in position against ${inp.vs} after a call, which is why the flatting range here is wider than from the blinds.`);
      add('raise', squeeze ? 'squeeze for value' : '3-bet for value', premium(val));
      add('raise', squeeze ? 'squeeze as a bluff (blockers)' : '3-bet as a bluff (blockers, playability)', bluffs(bl));
      add('call', squeeze ? 'overcall (implied odds)' : position === 'BB' ? 'defend (pot odds)' : 'flat call', take(call, squeeze ? speculative : undefined));
      if (position === 'SB') comments.push('SB: prefer 3-bet or fold — flatting out of position with the BB still to act is the weakest option.');
      if (position === 'BB') comments.push('BB: you close the action and get a discount, so defend widely; 3-bet a linear value range against late opens.');
      if (squeeze) comments.push('Squeeze larger than a normal 3-bet (about +1 open size per caller). The caller usually has a capped range, so value squeezes get paid and bluffs have fold equity.');
      if (!hasPremium) comments.push(`Your starting range for ${position} has no AA/KK/QQ/AK: it is capped, so 3-bet bluffs are less credible and the best plan is calling with the strong part and folding the rest.`);
      read(openW <= 0.8, `PFR ${pc(pfr)}: a tight opener — 3-bet mostly for value (QQ+, AK), fold dominated offsuit broadways, flat pairs to set-mine.`);
      read(openW >= 1.4, `PFR ${pc(pfr)}: a wide opener — widen value 3-bets (TT+, AQ+, AJs, KQs) and add suited-ace bluffs.`);
      read(g('limp') >= 0.2 && pfr <= 0.14, `Limps ${pc(g('limp'))}, raises ${pc(pfr)}: a limp-first player who raises is usually strong — tighten 3-bets and flats.`);
      read(g('coldCall') >= 0.16, `Cold-call ${pc(g('coldCall'))}: this player flats a lot — when you 3-bet or flat, expect them in the pot; prefer hands that play well multiway (pairs, suited).`);
      read(calling >= 0.15, `Calling tendency ${pc(calling + 0.5)}: they call 3-bets too much — 3-bet a wider linear value range, cut the bluffs.`);
      read(calling <= -0.12, `Calling tendency ${pc(calling + 0.5)}: they fold to 3-bets often — 3-bet bluffs gain value.`);
      read(commit >= 0.15, `Stack commitment ${pc(commit + 0.5)}: they stack off light — 3-bet for value more, bluff less.`);
      read(commit <= -0.15, `Stack commitment ${pc(commit + 0.5)}: they fold big pots without the nuts — 3-bet bluffs and pressure work.`);
      read(cbet >= 0.1, `Flop c-bet ${pc(g('flopCbet'))}: they c-bet almost always — flat more in position and float / raise their c-bets.`);
      read(cbet <= -0.12, `Flop c-bet ${pc(g('flopCbet'))}: they often check after raising — flat more and take the pot when checked to.`);
      read(bluffy >= 0.15, `Bluffing ${pc(t('bluffing') + 0.5)} / river bluffing ${pc(t('riverBluff') + 0.5)}: call more preflop with hands that bluff-catch well (pairs, Ax).`);
      read(bluffy <= -0.15, `Low bluffing: their big bets are value — call with hands that make the nuts (sets, suited), fold one-pair-type offsuit hands.`);
      read(trap >= 0.15, `Slow-playing ${pc(trap + 0.5)}: their flats/calls can hide monsters; be careful with thin value later.`);
      read(g('checkRaise') >= 0.12, `Check-raise ${pc(g('checkRaise'))}: expect raises when you bet the flop — flat hands that can continue against a raise.`);
      read(g('foldToCbet') >= 0.55, `Fold to c-bet ${pc(g('foldToCbet'))}: when you 3-bet and they call, c-bet them often.`);
      read(t('sizingSensitivity') <= -0.15, `Sizing sensitivity ${pc(t('sizingSensitivity') + 0.5)}: they don't react to sizes — use larger 3-bets with value.`);
      break;
    }
    case 'vs3bet': {
      let val = 0.02, bl = 0.006, call = 0.05;
      val *= clamp(tbW ** 0.6 * (1 + commit * 0.4), 0.6, 2);
      bl *= clamp(tbW ** 0.6 * (1 - calling * 1.2) * (1 - commit * 0.8) * (1 - trap * 0.4), 0, 2.2);
      call *= clamp(tbW ** 0.4 * (1 + bluffy * 0.4) * (1 + cbet * 0.4), 0.6, 1.7) * Math.sqrt(callR); // 3-bet pots are bigger: the cap bites
      val *= Math.sqrt(valR);
      if (short) { call *= 0.4; comments.push('Short stacks: 4-bet means all-in; call less.'); }
      add('raise', '4-bet for value', premium(val));
      add('raise', '4-bet bluff (ace blocker)', bluffs(bl));
      add('call', 'call the 3-bet (in position preferred)', take(call));
      comments.push('Out of position, call less and 4-bet or fold more; in position, flat with hands that play well (pairs, suited broadways, suited aces).');
      read(tbW <= 0.7, `3-bet ${pc(g('threeBet'))}: a tight 3-bettor — 4-bet only QQ+/AK, fold more, call with pairs and suited broadways in position.`);
      read(tbW >= 1.5, `3-bet ${pc(g('threeBet'))}: they 3-bet light — 4-bet wider for value (JJ+, AQs+) and call more in position.`);
      read(calling >= 0.15, `Calling tendency ${pc(calling + 0.5)}: they don't fold to 4-bets — no 4-bet bluffs.`);
      read(commit >= 0.15, `Stack commitment ${pc(commit + 0.5)}: they get it in light — 4-bet value wider.`);
      read(commit <= -0.15, `Stack commitment ${pc(commit + 0.5)}: they fold 3-bets to a 4-bet without a premium — 4-bet bluffs work.`);
      read(trap >= 0.15, `Slow-playing ${pc(trap + 0.5)}: a 3-bet from them is often a premium they want called — fewer 4-bet bluffs.`);
      read(cbet >= 0.1, `Flop c-bet ${pc(g('flopCbet'))}: after you call their 3-bet they bet most flops — call with hands that can float or raise.`);
      break;
    }
    case 'vs4bet': {
      let jam = 0.02, call = deep ? 0.012 : 0.006;
      jam *= clamp(Math.sqrt(tbW) * (1 + t('bluffing') * 0.5) * (1 + commit * 0.3) * (1 - trap * 0.3), 0.6, 2.2);
      call *= clamp(Math.sqrt(tbW) * (1 + bluffy * 0.4), 0.5, 1.8) * Math.sqrt(callR);
      add('raise', '5-bet / jam', premium(jam));
      add('call', 'call the 4-bet', take(call));
      comments.push('Facing a 4-bet, ranges are very narrow: stacks usually go in with KK+/AK; calling is mostly for deep stacks with hands that play post-flop.');
      read(tbW >= 1.5 || t('bluffing') >= 0.2, `Aggressive re-raiser (3-bet ${pc(g('threeBet'))}, bluffing ${pc(t('bluffing') + 0.5)}): 5-bet/jam QQ+ and AK, sometimes JJ.`);
      read(tbW <= 0.7, `3-bet ${pc(g('threeBet'))}: a tight player's 4-bet is AA/KK, sometimes QQ/AK — fold the rest.`);
      read(trap >= 0.15, `Slow-playing ${pc(trap + 0.5)}: a small 4-bet from them can be a trap — jam fewer marginal hands.`);
      break;
    }
    case 'limpVsRaise': {
      add('raise', 'limp-reraise (trap)', premium(clamp(0.015 * Math.sqrt(openW) * (1 + commit * 0.4), 0.008, 0.035)));
      add('call', 'limp-call (set-mine / suited)', take(clamp(0.08 * (1 + foldPost * 0.6 + bluffy * 0.3) * callR, 0.03, 0.14), speculative));
      comments.push('Limp-reraise only with the very top (AA/KK) and only if you limped on purpose to trap an aggressive raiser; otherwise limp-call hands with implied odds and fold the rest.');
      read(openW >= 1.4, `PFR ${pc(pfr)}: they raise limpers a lot — the trap works best against them; widen limp-reraises to QQ/AK.`);
      read(openW <= 0.8, `PFR ${pc(pfr)}: their raise over a limp is strong — limp-reraise only AA/KK, limp-call sets and suited hands.`);
      read(commit >= 0.15, `Stack commitment ${pc(commit + 0.5)}: they call limp-reraises light — trap with more value.`);
      read(foldPost >= 0.1, `Fold to c-bet ${pc(g('foldToCbet'))}: limp-call more and take the pot postflop.`);
      break;
    }
  }
  if (node !== 'unopened' && node !== 'vs4bet') postflop();
  comments.push(...reads);
  if (opp && !reads.length) comments.push(`${oppTxt}: every attribute is near average — stay close to the baseline widths shown.`);
  if (acts.some((a) => a.action === 'fold')) add('fold', 'fold', inStart.filter((c) => !used.has(c)));
  const suggestion: Partial<Record<ChartAction, Float64Array>> = {};
  for (const l of lines) if (l.action !== 'fold') {
    const a = suggestion[l.action] ?? (suggestion[l.action] = new Float64Array(NUM_COMBOS));
    for (let i = 0; i < NUM_COMBOS; i++) if (l.weights[i] > 0) a[i] = 1;
  }
  comments.push('These are general rules of thumb from your starting range, the opponent profile, position and stack depth — illustrative study heuristics, not solver output.');
  return { title: `${position}, ${NODE_LABEL[node].toLowerCase()}${inp.vs !== 'any' ? ` vs ${inp.vs}` : ''}`, lines, comments, suggestion };
}
