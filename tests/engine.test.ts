import { describe, it, expect } from 'vitest';
import { DECK, parseCards, parseCard, DuplicateCardError, assertUniqueCards, CardError } from '../src/engine/cards';
import {
  NUM_COMBOS, CLASS_COMBOS, classFromName, COMBO_HI, COMBO_LO, comboToString, comboId, CLASS_NAMES, classKind,
} from '../src/engine/combos';
import {
  countPossible, chainWeight, normalize, emptyRange, fullRange, rangeStats, multiply, totalWeight, possibleMask, effectiveWeights,
} from '../src/engine/range';
import { parseRange, rangeToNotation, RangeParseError, rangeFromCSV, rangeToCSV } from '../src/engine/parser';
import { evaluate, evaluateHand, categoryOf, HandCategory } from '../src/engine/evaluator';
import { boardContext, describeCombo } from '../src/engine/handinfo';
import { computeEquity, EquityError, requiredEquity, evCall, potOddsRatio, breakEvenFoldEquity, mulberry32 } from '../src/engine/equity';
import { validateModel, evaluateModel, ActionModel, InvalidModelError, completeDistribution } from '../src/engine/actions';
import { evaluateFilter, FilterExpr } from '../src/engine/filters';
import { categoryCounts } from '../src/engine/blockers';
import { classifyRange, strengthVsRange } from '../src/engine/buckets';
import { classifyBoard, classifyRunoutCard } from '../src/engine/board';
import { flopClasses, rankStructures, allFlops } from '../src/engine/flops';
import { replay, maskFor, activeEvents, explainCombo } from '../src/engine/session';
import { demoSession, newSession, evId } from '../src/engine/factory';
import { builtinProfiles } from '../src/engine/profiles';
import { baseConfig, initialState, applyAction, legalActions, GameError, sidePots, dealStreet } from '../src/engine/game';
import { riverAnalysis } from '../src/engine/river';
import { importSolverCSV, importSolverJSON } from '../src/engine/solver';
import { classifyPreflopAction, topPercent, preflopActionFactor } from '../src/engine/preflop';

const profiles = Object.fromEntries(builtinProfiles().map((p) => [p.id, p]));
const hand = (s: string) => parseCards(s) as [number, number];
const combosOf = (name: string) => CLASS_COMBOS[classFromName(name)].map(comboToString).sort();

describe('1–5 deck and combinations', () => {
  it('1. generates exactly 52 unique cards', () => {
    expect(DECK.length).toBe(52);
    expect(new Set(DECK).size).toBe(52);
  });
  it('2. generates exactly 1,326 unique starting combinations (78 pairs / 312 suited / 936 offsuit)', () => {
    expect(NUM_COMBOS).toBe(1326);
    const keys = new Set<string>();
    let pairs = 0, suited = 0, offsuit = 0;
    for (let i = 0; i < NUM_COMBOS; i++) {
      expect(COMBO_HI[i]).toBeGreaterThan(COMBO_LO[i]);
      keys.add(`${COMBO_HI[i]}-${COMBO_LO[i]}`);
      expect(comboId(COMBO_HI[i], COMBO_LO[i])).toBe(i);
      expect(comboId(COMBO_LO[i], COMBO_HI[i])).toBe(i);
    }
    expect(keys.size).toBe(1326);
    for (let c = 0; c < 169; c++) {
      const k = classKind(c), n = CLASS_COMBOS[c].length;
      if (k === 'pair') pairs += n; else if (k === 'suited') suited += n; else offsuit += n;
    }
    expect([pairs, suited, offsuit]).toEqual([78, 312, 936]);
    expect(CLASS_NAMES.length).toBe(169);
  });
  it('3. AA has six combinations', () => expect(combosOf('AA').length).toBe(6));
  it('4. AKs has four combinations (AsKs, AhKh, AdKd, AcKc)', () => expect(combosOf('AKs')).toEqual(['AcKc', 'AdKd', 'AhKh', 'AsKs']));
  it('5. AKo has twelve combinations', () => {
    const c = combosOf('AKo');
    expect(c.length).toBe(12);
    expect(c.every((x) => x[1] !== x[3])).toBe(true);
  });
});

describe('6–11 card removal', () => {
  const hero = parseCards('AsQc');
  const flop = parseCards('Ks8s4d');
  it('6. two hero cards leave 1,225 opponent combos', () => expect(countPossible(hero)).toBe(1225));
  it('7. after the flop 1,081 remain', () => expect(countPossible([...hero, ...flop])).toBe(1081));
  it('8. after the turn 1,035 remain', () => expect(countPossible([...hero, ...flop, parseCard('2h')])).toBe(1035));
  it('9. after the river 990 remain', () => expect(countPossible([...hero, ...flop, parseCard('2h'), parseCard('Qs')])).toBe(990));
  it('10. blocks exactly the combos containing known cards', () => {
    const m = possibleMask(hero);
    for (let i = 0; i < NUM_COMBOS; i++) {
      const touches = hero.includes(COMBO_HI[i]) || hero.includes(COMBO_LO[i]);
      expect(m[i]).toBe(touches ? 0 : 1);
    }
    // AKs: AsKs blocked by the A♠, the other three survive
    const aks = CLASS_COMBOS[classFromName('AKs')].filter((i) => m[i]).map(comboToString).sort();
    expect(aks).toEqual(['AcKc', 'AdKd', 'AhKh']);
    // card removal keeps the stored weight; only effective weight is 0
    const w = fullRange();
    const eff = effectiveWeights(w, m);
    expect(w[comboId(parseCard('As'), parseCard('Ks'))]).toBe(1);
    expect(eff[comboId(parseCard('As'), parseCard('Ks'))]).toBe(0);
  });
  it('11. rejects duplicate cards', () => {
    expect(() => parseCards('AsAs')).toThrow(DuplicateCardError);
    expect(() => assertUniqueCards([1, 2, 1])).toThrow(DuplicateCardError);
    expect(() => countPossible([5, 5])).toThrow(CardError);
    expect(() => parseCard('Xx')).toThrow(CardError);
    expect(() => computeEquity({ board: parseCards('Ks8s4d'), players: [{ kind: 'hand', cards: hand('KsQd') }, { kind: 'hand', cards: hand('AhAd') }] })).toThrow(EquityError);
  });
});

describe('12–15 weighting', () => {
  it('12. multiplies sequential weights (0.80 × 0.50 × 0.40 × 0.25 = 0.04)', () => {
    expect(chainWeight(0.8, [0.5, 0.4, 0.25])).toBeCloseTo(0.04, 15);
    const w = emptyRange();
    w[0] = 0.8;
    const f = (x: number) => { const a = new Float64Array(NUM_COMBOS).fill(1); a[0] = x; return a; };
    const final = multiply(multiply(multiply(w, f(0.5)), f(0.4)), f(0.25));
    expect(final[0]).toBeCloseTo(0.04, 15);
    expect(() => chainWeight(0.8, [1.2])).toThrow();
  });
  it('13. normalizes weighted ranges', () => {
    const w = emptyRange();
    w[0] = 0.5; w[1] = 0.25; w[2] = 0.25;
    const n = normalize(w);
    expect(n[0]).toBeCloseTo(0.5);
    expect(totalWeight(n)).toBeCloseTo(1, 12);
    const st = rangeStats(parseRange('AA,AKs:0.5'), null);
    expect(st.rawCombos).toBe(10);
    expect(st.weightedCombos).toBeCloseTo(8);
  });
  it('14. handles empty ranges safely', () => {
    const n = normalize(emptyRange());
    expect([...n].every((x) => x === 0)).toBe(true);
    const st = rangeStats(emptyRange(), possibleMask(DECK.slice(0, 52)));
    expect(st.possibleCombos).toBe(0);
    expect(st.percentOfPossible).toBe(0);
    expect(Number.isNaN(st.percentOfAllHands)).toBe(false);
  });
  it('15. prevents invalid action probability distributions', () => {
    const bad: ActionModel = { source: 'user', actions: ['fold', 'call', 'raise'], observed: 'call', rules: [{ id: 'r', target: { kind: 'all' }, freqs: { fold: 0.5, call: 0.6, raise: 0 } }], defaultFreqs: { fold: 0.5, call: 0.5 }, description: [] };
    expect(validateModel(bad).length).toBeGreaterThan(0);
    expect(() => evaluateModel(bad, { assignments: null, weights: fullRange(), mask: null })).toThrow(InvalidModelError);
    const illegal: ActionModel = { ...bad, rules: [], defaultFreqs: { fold: 0.5, check: 0.5 } };
    expect(validateModel(illegal).join()).toMatch(/not a legal action/);
    const ok: ActionModel = { ...bad, rules: [{ id: 'r', target: { kind: 'notation', text: 'AA' }, freqs: { fold: 0, call: 0.3, raise: 0.7 } }] };
    expect(validateModel(ok)).toEqual([]);
    const r = evaluateModel(ok, { assignments: null, weights: fullRange(), mask: null });
    expect(r.factor[CLASS_COMBOS[classFromName('AA')][0]]).toBeCloseTo(0.3);
    expect(r.factor[CLASS_COMBOS[classFromName('KK')][0]]).toBeCloseTo(0.5);
    const done = completeDistribution({ call: 0.7 }, ['fold', 'call', 'raise'], ['call']);
    expect((done.fold ?? 0) + (done.call ?? 0) + (done.raise ?? 0)).toBeCloseTo(1);
  });
});

describe('16 pot odds & EV', () => {
  it('16. pot odds and required equity', () => {
    // Pot $100, bet $75: required = 75 / (100 + 75 + 75) = 30%
    expect(requiredEquity(175, 75)).toBeCloseTo(0.3, 12);
    expect(potOddsRatio(175, 75)).toBeCloseTo(175 / 75);
    expect(evCall(175, 75, 0.3)).toBeCloseTo(0, 12);
    expect(evCall(175, 75, 0.5)).toBeCloseTo(50, 12);
    expect(breakEvenFoldEquity(50, 100)).toBeCloseTo(1 / 3);
  });
});

describe('17–19 evaluation, draws, equity', () => {
  it('17a. 5-card category counts over all 2,598,960 hands', () => {
    const counts = new Array(9).fill(0);
    const h = [0, 0, 0, 0, 0];
    for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++) for (let d = c + 1; d < 52; d++) for (let e = d + 1; e < 52; e++) {
      h[0] = a; h[1] = b; h[2] = c; h[3] = d; h[4] = e;
      counts[categoryOf(evaluate(h, 5))]++;
    }
    expect(counts).toEqual([1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
  }, 60000);
  it('17b. recognizes straights, flushes, sets and kicker ordering', () => {
    const b = parseCards('Ks8s4d');
    const cat = (hh: string, board: number[]) => categoryOf(evaluateHand(...hand(hh), board));
    expect(cat('8h8d', b)).toBe(HandCategory.Trips);
    expect(cat('As2s', parseCards('Ks8s4d2hQs'))).toBe(HandCategory.Flush);
    expect(cat('5c3d', parseCards('Ks4d2h6c9s'))).toBe(HandCategory.Straight);
    expect(cat('Ah2d', parseCards('3c4d5hKsQs'))).toBe(HandCategory.Straight); // wheel
    expect(evaluateHand(...hand('6c7d'), parseCards('3c4d5hKsQs'))).toBeGreaterThan(evaluateHand(...hand('Ah2d'), parseCards('3c4d5hKsQs')));
    expect(evaluateHand(...hand('KhAd'), b)).toBeGreaterThan(evaluateHand(...hand('KhQd'), b)); // kicker
    const ctx = boardContext(b);
    expect(describeCombo(ctx, comboId(...hand('8h8d'))).made).toContain('set');
    expect(describeCombo(ctx, comboId(...hand('AhKd'))).made).toEqual(expect.arrayContaining(['topPair', 'topKicker']));
    expect(describeCombo(ctx, comboId(...hand('QhQd'))).made).toContain('middlePair');
    expect(describeCombo(ctx, comboId(...hand('AhAd'))).made).toContain('overpair');
    expect(describeCombo(ctx, comboId(...hand('3h3d'))).made).toContain('underpair');
    expect(describeCombo(ctx, comboId(...hand('Kh8d'))).made).toContain('twoPair');
  });
  it('18. recognizes relevant draws', () => {
    const d = (hh: string, board: string) => describeCombo(boardContext(parseCards(board)), comboId(...hand(hh)));
    const jt = d('JsTs', '9s8d2s');
    expect(jt.draws).toEqual(expect.arrayContaining(['flushDraw', 'oesd', 'comboDraw']));
    expect(jt.strongOuts).toBe(15);
    expect(d('7c6c', '9h8d2s').draws).toContain('oesd');
    expect(d('7c6c', '9h8d2s').strongOuts).toBe(8);
    expect(d('JcTc', '9h7d2s').draws).toContain('gutshot');
    expect(d('Jc9c', 'KhTd7s').draws).toContain('doubleGutshot');
    expect(d('Ah5h', 'Kh8h2c').draws).toContain('nutFlushDraw');
    expect(d('Qh5h', 'Kh8h2c').draws).toContain('flushDraw');
    expect(d('Qh5h', 'Kh8c2c').draws).toContain('backdoorFlushDraw');
    expect(d('Ah2d', '3c4h9s').draws).toContain('gutshot'); // wheel gutshot
    expect(d('5c6d', '3c4h9s').draws).toContain('oesd');
  });
  it('19. handles ties and split pots', () => {
    const r = computeEquity({ board: parseCards('2c3d7h8sJd'), players: [{ kind: 'hand', cards: hand('AsKd') }, { kind: 'hand', cards: hand('AcKh') }] });
    expect(r.equity[0]).toBeCloseTo(0.5, 12);
    expect(r.tie[0]).toBeCloseTo(1, 12);
    const mw = computeEquity({ board: parseCards('AhKhQh'), players: [{ kind: 'hand', cards: hand('JhTh') }, { kind: 'hand', cards: hand('2c2d') }, { kind: 'hand', cards: hand('3c3d') }] });
    expect(mw.equity[0]).toBeCloseTo(1, 12);
    expect(mw.equity.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    const board5 = parseCards('AhKhQhJhTh'); // royal on board: everyone splits
    const split = computeEquity({ board: board5, players: [{ kind: 'hand', cards: hand('2c2d') }, { kind: 'hand', cards: hand('3c3d') }, { kind: 'hand', cards: hand('4c4d') }] });
    for (const e of split.equity) expect(e).toBeCloseTo(1 / 3, 12);
  });
  it('exact sweep equity matches brute-force enumeration with card removal', () => {
    const board = parseCards('Ks8s4d2h');
    const A = parseRange('AsQs,KhQh:0.5,8h8c,7s6s:0.3');
    const B = parseRange('AhKh,QsJs:0.7,8d8c,TcTd:0.4,As5s');
    const r = computeEquity({ board, players: [{ kind: 'range', weights: A }, { kind: 'range', weights: B }], method: 'exact' });
    let num = 0, den = 0;
    for (let a = 0; a < NUM_COMBOS; a++) for (let b = 0; b < NUM_COMBOS; b++) {
      if (!(A[a] > 0 && B[b] > 0)) continue;
      const cards = [COMBO_HI[a], COMBO_LO[a], COMBO_HI[b], COMBO_LO[b], ...board];
      if (new Set(cards).size !== cards.length) continue;
      for (let c = 0; c < 52; c++) {
        if (cards.includes(c)) continue;
        const bd = [...board, c];
        const sa = evaluateHand(COMBO_HI[a], COMBO_LO[a], bd), sb = evaluateHand(COMBO_HI[b], COMBO_LO[b], bd);
        const w = A[a] * B[b];
        num += w * (sa > sb ? 1 : sa === sb ? 0.5 : 0);
        den += w;
      }
    }
    expect(r.equity[0]).toBeCloseTo(num / den, 12);
  });
  it('Monte Carlo is reproducible with a seed and close to exact', () => {
    const req = { board: parseCards('Ks8s4d'), players: [{ kind: 'hand' as const, cards: hand('AsQc') }, { kind: 'range' as const, weights: parseRange('22+,AJs+,KQs,AKo') }], method: 'montecarlo' as const, samples: 40000, seed: 7 };
    const a = computeEquity(req), b = computeEquity(req);
    expect(a.equity[0]).toBe(b.equity[0]);
    const ex = computeEquity({ ...req, method: 'exact' });
    expect(Math.abs(a.equity[0] - ex.equity[0])).toBeLessThan(4 * a.stderr![0] + 0.002);
  });
});

describe('20–23 sessions, filters, modes', () => {
  it('20. snapshots are independent: navigating back and forward preserves state', () => {
    const s = demoSession();
    const r1 = replay(s, { profiles });
    expect(r1.error).toBeNull();
    const snaps = r1.snapshots;
    const copy = snaps.map((x) => new Float64Array(x.ranges.BB));
    // replay again (forward navigation recomputes) — earlier snapshots unchanged and identical
    const r2 = replay(s, { profiles });
    snaps.forEach((sn, k) => {
      expect([...sn.ranges.BB]).toEqual([...copy[k]]);
      expect([...r2.snapshots[k].ranges.BB]).toEqual([...copy[k]]);
    });
    // weights never increase along the line (each action multiplies by a probability)
    for (let k = 1; k < snaps.length; k++) for (let i = 0; i < NUM_COMBOS; i += 7) expect(snaps[k].ranges.BB[i]).toBeLessThanOrEqual(snaps[k - 1].ranges.BB[i] + 1e-15);
  });
  it('21. editing an earlier event recalculates subsequent ranges', () => {
    const s = demoSession();
    const before = replay(s, { profiles }).snapshots;
    const s2 = structuredClone(s);
    const ev = s2.lines[0].events.find((e) => e.kind === 'action' && e.position === 'BTN' && e.amount === 4)!;
    (ev as { amount?: number }).amount = 12; // flop bet 33% -> 100% pot
    const after = replay(s2, { profiles });
    expect(after.error).toBeNull();
    const last = before.length - 1;
    expect(after.snapshots.length).toBe(before.length);
    let diff = 0;
    for (let i = 0; i < NUM_COMBOS; i++) diff += Math.abs(after.snapshots[last].ranges.BB[i] - before[last].ranges.BB[i]);
    expect(diff).toBeGreaterThan(0.01);
    // removing the turn bet + call makes later events illegal/different, replay reports a clean error or state
    const s3 = structuredClone(s);
    s3.lines[0].events.splice(8, 2);
    const r3 = replay(s3, { profiles });
    expect(r3.error).not.toBeNull();
    expect(r3.error!.index).toBe(8);
  });
  it('22. visual filters never modify range weights', () => {
    const w = parseRange('22+,A2s+,KQo');
    const snapshot = new Float64Array(w);
    const assign = classifyRange(null, { board: parseCards('Ks8s4d') });
    const expr: FilterExpr = { op: 'and', children: [
      { op: 'pred', pred: { p: 'containsSuit', suit: 3 } },
      { op: 'or', children: [{ op: 'pred', pred: { p: 'draw', tag: 'gutshot' } }, { op: 'pred', pred: { p: 'anyFlushDraw' } }] },
      { op: 'pred', pred: { p: 'weight', op: '>=', value: 0.2 } },
    ] };
    const m = evaluateFilter(expr, { weights: w, mask: null, assignments: assign });
    expect([...w]).toEqual([...snapshot]);
    // every match contains a spade, has a FD or gutshot, and weight ≥ 0.2
    for (let i = 0; i < NUM_COMBOS; i++) if (m[i]) {
      expect((COMBO_HI[i] & 3) === 3 || (COMBO_LO[i] & 3) === 3).toBe(true);
      expect(w[i]).toBeGreaterThanOrEqual(0.2);
    }
    expect(m.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    const not = evaluateFilter({ op: 'not', child: expr }, { weights: w, mask: null, assignments: assign });
    for (let i = 0; i < NUM_COMBOS; i++) expect(m[i] + not[i]).toBe(1);
  });
  it('23. distinguishes actual-hand analysis from range-vs-range analysis', () => {
    const s = demoSession();
    const board = parseCards('Ks8s4d');
    const asKs = comboId(parseCard('As'), parseCard('Kd'));
    expect(maskFor(s, board, 'BB')[asKs]).toBe(0); // hero's A♠ blocks villain combos
    expect(maskFor(s, board, 'BTN')[asKs]).toBe(1); // hero's own tracked range is not blocked by its own cards
    const r = { ...s, mode: 'range' as const };
    expect(maskFor(r, board, 'BB')[asKs]).toBe(1); // hypothetical hero range: actual cards not removed
  });
});

describe('24–25 equity validation & persistence', () => {
  it('24. rejects incompatible hand pairs and fully incompatible ranges', () => {
    expect(() => computeEquity({ board: [], players: [{ kind: 'hand', cards: hand('AsKs') }, { kind: 'hand', cards: hand('AsQd') }] })).toThrow(EquityError);
    expect(() => computeEquity({ board: [], players: [{ kind: 'range', weights: parseRange('AsKs') }, { kind: 'range', weights: parseRange('AsQs,KsQd') }], method: 'exact' })).toThrow(EquityError);
  });
});

describe('extra: blocker example', () => {
  it('A♠ blocks 9 of 45 two-spade flushes on K♠8♠4♦2♥Q♠, leaving 36', () => {
    const board = parseCards('Ks8s4d2hQs');
    const [noHero] = categoryCounts(board, [], [], null, ['twoCardFlush']);
    expect(noHero.theoretical).toBe(45);
    const [withHero] = categoryCounts(board, parseCards('AsQc'), [], null, ['twoCardFlush']);
    expect(withHero.blockedByHero).toBe(9);
    expect(withHero.remaining).toBe(36);
  });
});

describe('parser', () => {
  it('parses standard notation', () => {
    const n = (t: string) => { const w = parseRange(t); let k = 0; for (const x of w) if (x > 0) k++; return k; };
    expect(n('22+')).toBe(78);
    expect(n('A2s+')).toBe(48);
    expect(n('K9s+')).toBe(16);
    expect(n('QTs+')).toBe(8);
    expect(n('AJo+')).toBe(36);
    expect(n('KQo')).toBe(12);
    expect(n('AK')).toBe(16);
    expect(n('77-55')).toBe(18);
    expect(n('A5s-A2s')).toBe(16);
    expect(n('T9s-65s')).toBe(20);
    expect(n('any')).toBe(1326);
    expect(n('22+, A2s+, K9s+, QTs+, JTs, T9s, 98s, AJo+, KQo')).toBe(78 + 48 + 16 + 8 + 4 + 4 + 4 + 36 + 12);
  });
  it('parses weights and explicit combos', () => {
    const w = parseRange('AKs:0.5,AsKs:0.75,[25]QQ[/25],JJ:40%');
    expect(w[comboId(parseCard('As'), parseCard('Ks'))]).toBe(0.75);
    expect(w[comboId(parseCard('Ah'), parseCard('Kh'))]).toBe(0.5);
    expect(w[CLASS_COMBOS[classFromName('QQ')][0]]).toBe(0.25);
    expect(w[CLASS_COMBOS[classFromName('JJ')][0]]).toBeCloseTo(0.4);
    expect(() => parseRange('AKs:1.5')).toThrow(RangeParseError);
    expect(() => parseRange('AXs')).toThrow(RangeParseError);
    expect(() => parseRange('AsAs')).toThrow(RangeParseError);
  });
  it('round-trips notation and CSV exactly', () => {
    const src = parseRange('22+,A2s+,K9s+,QTs+,JTs,T9s,98s,AJo+,KQo,76s:0.5,AsKd:0.3,65s:0.123456');
    expect([...parseRange(rangeToNotation(src))]).toEqual([...src]);
    expect([...rangeFromCSV(rangeToCSV(src))]).toEqual([...src]);
    expect(rangeToNotation(parseRange('22+,A2s+'))).toBe('22+,A2s+');
  });
});

describe('game engine', () => {
  it('computes pot, legal actions and validates order', () => {
    const cfg = baseConfig({ tableSize: 8, smallBlind: 1, bigBlind: 2, defaultStack: 200 });
    let g = initialState(cfg, []);
    expect(g.pot).toBe(3);
    expect(g.players[g.toAct!].position).toBe('UTG');
    expect(() => applyAction(g, { position: 'BTN', type: 'fold' })).toThrow(GameError);
    g = applyAction(g, { position: 'UTG', type: 'raise', amount: 6 });
    expect(() => applyAction(g, { position: 'UTG+1', type: 'raise', amount: 8 })).toThrow(/Minimum raise/);
    for (const p of ['UTG+1', 'LJ', 'HJ', 'CO']) g = applyAction(g, { position: p, type: 'fold' });
    g = applyAction(g, { position: 'BTN', type: 'call' });
    g = applyAction(g, { position: 'SB', type: 'fold' });
    expect(legalActions(g)!.position).toBe('BB');
    g = applyAction(g, { position: 'BB', type: 'call' });
    expect(g.roundComplete).toBe(true);
    expect(g.pot).toBe(19);
    g = dealStreet(g, parseCards('Ks8s4d'));
    expect(g.players[g.toAct!].position).toBe('BB');
    expect(() => applyAction(g, { position: 'BB', type: 'call' })).toThrow();
  });
  it('builds side pots', () => {
    const cfg = baseConfig({ tableSize: 6, defaultStack: 100 });
    let g = initialState(cfg, [{ position: 'LJ', name: '', stack: 20, isHero: false, inHand: true, profileId: '' }]);
    g = applyAction(g, { position: 'LJ', type: 'allin' });
    g = applyAction(g, { position: 'HJ', type: 'raise', amount: 60 });
    g = applyAction(g, { position: 'CO', type: 'call' });
    g = applyAction(g, { position: 'BTN', type: 'fold' });
    g = applyAction(g, { position: 'SB', type: 'fold' });
    g = applyAction(g, { position: 'BB', type: 'fold' });
    const pots = sidePots(g);
    expect(pots[0].amount).toBe(20 * 3 + 1 + 2);
    expect(pots[1].amount).toBe(80);
    expect(pots[1].eligible).toEqual(['HJ', 'CO']);
  });
  it('classifies preflop scenarios', () => {
    const cfg = baseConfig({ tableSize: 9 });
    let g = initialState(cfg, []);
    g = applyAction(g, { position: 'UTG', type: 'call' });
    expect(classifyPreflopAction(g.history, 'UTG+1', 'call')).toBe('overlimp');
    expect(classifyPreflopAction(g.history, 'UTG+1', 'raise')).toBe('isoRaise');
    g = applyAction(g, { position: 'UTG+1', type: 'raise', amount: 10 });
    expect(classifyPreflopAction(g.history, 'UTG+2', 'raise')).toBe('threeBet');
    expect(classifyPreflopAction(g.history, 'UTG+2', 'call')).toBe('coldCall');
    g = applyAction(g, { position: 'UTG+2', type: 'call' });
    expect(classifyPreflopAction(g.history, 'LJ', 'raise')).toBe('squeeze');
    expect(classifyPreflopAction(g.history, 'BB', 'call')).toBe('blindDefense');
  });
});

describe('board, buckets, flops, river, solver', () => {
  it('classifies boards and runout cards', () => {
    const t = classifyBoard(parseCards('Ks8s4d'));
    expect(t.suitPattern).toBe('two-tone');
    expect(t.paired).toBe(false);
    expect(classifyBoard(parseCards('9h8h7h')).suitPattern).toBe('monotone');
    expect(classifyBoard(parseCards('9h8h7h')).connectedness).toBe('connected');
    const q = classifyRunoutCard(parseCards('Ks8s4d2h'), parseCard('Qs'));
    expect(q.tags).toContain('flush-completing');
    expect(classifyRunoutCard(parseCards('Ks8s4d'), parseCard('2h')).tags).toContain('blank');
    expect(classifyRunoutCard(parseCards('Ks8s4d'), parseCard('8h')).tags).toContain('board-pairing');
    expect(classifyRunoutCard(parseCards('Ks8s4d'), parseCard('Ah')).tags).toContain('overcard');
  });
  it('assigns exactly one primary bucket per combo, situationally', () => {
    const board = parseCards('Ks8s4d');
    const a = classifyRange(null, { board, spr: 1.5 });
    const b = classifyRange(null, { board, spr: 12 });
    const ak = comboId(...hand('AhKd'));
    expect(a[ak]!.bucket).toBe('cpfs');
    expect(b[ak]!.bucket).not.toBe('cpfs'); // top pair is not CPFS deep
    const sets = comboId(...hand('8h8d'));
    expect(b[sets]!.bucket).toBe('cpfs');
    const n = a.filter(Boolean).length;
    expect(n).toBe(1176); // C(49,2) — every possible combo has one bucket
    const s = strengthVsRange(boardContext(board), null);
    expect(s[comboId(...hand('KhKd'))]).toBeGreaterThan(0.99);
  });
  it('flop database: 22,100 flops, 455 rank structures, 1,755 isomorphism classes', () => {
    expect(allFlops().length).toBe(22100);
    expect(rankStructures().length).toBe(455);
    const cls = flopClasses();
    expect(cls.length).toBe(1755);
    expect(cls.reduce((s, c) => s + c.weight, 0)).toBe(22100);
  });
  it('river analysis: value/bluff split and pure bluff-catcher maths', () => {
    const board = parseCards('Ks8s4d2hQs');
    const range = parseRange('AsJs,AdKd,7s6s,JsTs,KhQh');
    const mask = possibleMask(board);
    const r = riverAnalysis({ board, hero: hand('AhKc'), range, baseMask: mask, assign: null, pot: 100, bet: 75 });
    expect(r.requiredEquity).toBeCloseTo(0.3);
    // vs hero AK (top pair top kicker): flushes AsJs, 7s6s, JsTs and two pair KhQh beat; AdKd ties
    expect(r.beatsHero).toBeCloseTo(4);
    expect(r.tiesHero).toBeCloseTo(1);
    expect(r.equity).toBeCloseTo(0.5 / 5);
  });
  it('imports solver CSV/JSON with validation', () => {
    const ok = importSolverCSV('combo,check,bet33\nAsKs,0.25,0.75\nQQ,1,0', { name: 't', position: 'BTN' });
    expect(ok.ok).toBe(true);
    expect(ok.reference!.actions.length).toBe(2);
    const bad = importSolverCSV('combo,weight\nAsKs,1.5', { name: 't', position: 'BTN' });
    expect(bad.ok).toBe(false);
    const warn = importSolverCSV('combo,check,bet\nAsKs,0.5,0.2', { name: 't', position: 'BTN' });
    expect(warn.warnings.join()).toMatch(/sum/);
    const j = importSolverJSON(JSON.stringify({ format: 'rangelab-solver-v1', name: 'x', board: 'Ks8s4d', ranges: [{ position: 'BB', range: 'AA,KK:0.5' }], actions: [{ name: 'bet', combos: { AsKs: 0.3 } }] }));
    expect(j.ok).toBe(true);
    expect(importSolverJSON('{"format":"other"}').ok).toBe(false);
  });
  it('explains combo weight changes in plain language', () => {
    const s = demoSession();
    const r = replay(s, { profiles });
    const id = comboId(...hand('QsJs'));
    const lines = explainCombo(s, r.snapshots, r.snapshots.length - 1, 'BB', id);
    expect(lines.join('\n')).toMatch(/Q♠ appeared on the board/);
    expect(lines.join('\n')).toMatch(/New weight =/);
  });
  it('preflop illustrative widths are exact fractions of all combos', () => {
    const w = topPercent(0.2);
    expect(totalWeight(w)).toBeCloseTo(0.2 * 1326, 9);
  });
  it('new sessions replay to a valid empty state', () => {
    const s = newSession(baseConfig(), 'CO', ['BTN']);
    const r = replay(s, { profiles });
    expect(r.error).toBeNull();
    expect(r.snapshots.length).toBe(1);
    expect(activeEvents(s).length).toBe(0);
    void evId;
  });
});

describe('preflop model consistency', () => {
  it('blind defense down-weights 3-bet hands instead of removing them, and call + 3-bet ≤ 1 per combo', () => {
    const profile = builtinProfiles().find((p) => p.id === 'tmpl-unknown')!;
    const base = { tableSize: 9 as const, position: 'BB', profile, effStackBB: 100, facingSizeBB: 3, current: new Float64Array(1326).fill(1) };
    const call = preflopActionFactor({ ...base, scenario: 'blindDefense' }).factor;
    const tb = preflopActionFactor({ ...base, scenario: 'threeBet' }).factor;
    const aa = parseRange('AA');
    for (let i = 0; i < 1326; i++) {
      if (aa[i]) expect(call[i]).toBeGreaterThan(0);
      expect(call[i] + tb[i]).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
});

describe('random flop / turn / river dealing', () => {
  it('pool sizes: 22,100 flops; card removal; 1,755 classes', async () => {
    const { flopDrawPool } = await import('../src/engine/flops');
    expect(flopDrawPool()).toEqual({ flops: 22100, classes: 1755 });
    expect(flopDrawPool({ exclude: parseCards('As') }).flops).toBe(20825); // C(51,3)
    expect(flopDrawPool({ exclude: parseCards('AsKd') }).flops).toBe(19600); // C(50,3), as in the A♠K♥ drill pool
  });
  it('never deals a known card and returns valid boards', async () => {
    const { drawFlop, drawBoardTo } = await import('../src/engine/flops');
    const rng = mulberry32(7);
    const ex = parseCards('AsKhQd2c');
    for (let i = 0; i < 2000; i++) {
      const f = drawFlop({ exclude: ex, mode: i % 2 ? 'class' : 'deal', rng });
      expect(new Set(f).size).toBe(3);
      for (const c of f) expect(ex).not.toContain(c);
      const b = drawBoardTo(f, 5, { exclude: ex, rng });
      expect(b.slice(0, 3)).toEqual(f);
      expect(new Set([...b, ...ex]).size).toBe(9);
    }
  });
  it('deal mode follows real odds; class mode weights each class equally', async () => {
    const { drawFlop, flopDrawPool } = await import('../src/engine/flops');
    const mono = (f: number[]) => new Set(f.map((c) => c & 3)).size === 1;
    const N = 40000, M = 4000;
    let d = 0, dl = 0, c = 0;
    const r1 = mulberry32(11), r2 = mulberry32(12), r3 = mulberry32(13);
    const noFilter = (_: unknown) => true; // forces the weighted class-list path for deal mode
    for (let i = 0; i < N; i++) {
      if (mono(drawFlop({ mode: 'deal', rng: r1 }))) d++;
      if (mono(drawFlop({ mode: 'class', rng: r2 }))) c++;
    }
    for (let i = 0; i < M; i++) if (mono(drawFlop({ mode: 'deal', rng: r3, filter: noFilter }))) dl++;
    // monotone: 1,144 of 22,100 flops (5.18%), 286 of 1,755 classes (16.3%)
    expect(Math.abs(d / N - 1144 / 22100)).toBeLessThan(0.006);
    expect(Math.abs(dl / M - 1144 / 22100)).toBeLessThan(0.015);
    expect(Math.abs(c / N - 286 / 1755)).toBeLessThan(0.01);
    expect(flopDrawPool({ filter: (k) => k.texture.suitPattern === 'monotone' })).toEqual({ flops: 1144, classes: 286 });
  });
  it('filters restrict the draw', async () => {
    const { drawFlop } = await import('../src/engine/flops');
    const rng = mulberry32(3);
    for (let i = 0; i < 300; i++) {
      const f = drawFlop({ rng, filter: (k) => k.texture.paired });
      expect(new Set(f.map((x) => x >> 2)).size).toBeLessThan(3);
    }
  });
});
