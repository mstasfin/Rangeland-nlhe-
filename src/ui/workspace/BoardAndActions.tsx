import { useState } from 'react';
import { useWS } from './context';
import { nextDecision, autoFolds, HandEvent, activeEvents } from '../../engine/session';
import { effectiveStack, sidePots, sprAtStreetStart, ActionType, GameState, legalActions, applyAction, dealStreet, rakeFor } from '../../engine/game';
import { requiredEquity, requiredEquityRaked, potOddsRatio } from '../../engine/equity';
import { classifyBoard, classifyRunoutCard } from '../../engine/board';
import { evId } from '../../engine/factory';
import { drawFlop, drawNextCard, randomCards } from '../../engine/flops';
import { cardToPretty } from '../../engine/cards';
import { useApp } from '../../store/app';
import { uiAlert, uiConfirm } from '../dialogs';
import { CardPicker, PlayingCard, Stat, money, pct, Tip, DieButton } from '../common';

const STREET_OF_LEN: Record<number, string> = { 0: 'flop', 3: 'turn', 4: 'river' };

/** Check/call actions that close the current betting round (calls where a bet is open). */
function closeRound(g0: GameState): { events: HandEvent[]; game: GameState; text: string[] } {
  let g = autoFolds(g0);
  const events: HandEvent[] = [];
  const text: string[] = [];
  let guard = 0;
  while (!g.roundComplete && !g.handOver && guard++ < 40) {
    const la = legalActions(g);
    if (!la) break;
    const type: ActionType = la.canCheck ? 'check' : 'call';
    events.push({ id: evId(), kind: 'action', position: la.position, type });
    text.push(`${la.position} ${type}s`);
    g = autoFolds(applyAction(g, { position: la.position, type }));
  }
  return { events, game: g, text };
}

const BET_PCTS = [0.1, 0.2, 0.25, 0.33, 0.5, 0.66, 0.75, 1, 1.25, 1.5, 2, 3];
const OPEN_X = [2, 2.5, 3, 4, 5];

export function BoardAndActions() {
  const ws = useWS();
  const { snap, session } = ws;
  const [pick, setPick] = useState(false);
  const [custom, setCustom] = useState('');
  const { game, legal } = nextDecision(snap);
  const cur = session.config.currency;
  const bb = session.config.bigBlind;
  const heroIdx = game.players.findIndex((p) => p.isHero);
  const actorIdx = game.toAct;
  const refIdx = actorIdx ?? (heroIdx >= 0 ? heroIdx : 0);
  const eff = effectiveStack(game, refIdx);
  const spr = sprAtStreetStart(game, refIdx);
  const toCall = legal?.callAmount ?? 0;
  const rakeIfCalled = toCall > 0 ? rakeFor(session.config, game.pot + toCall) : 0;
  const needStreet = game.roundComplete && !game.handOver;
  const streetName = game.street === 'preflop' ? 'flop' : game.street === 'flop' ? 'turn' : 'river';
  const act = (type: ActionType, amount?: number) => {
    if (!legal) return;
    ws.insertEvent({ id: evId(), kind: 'action', position: legal.position, type, amount: amount === undefined ? undefined : Math.round(amount * 100) / 100 });
  };
  const flopMode = useApp((a) => a.settings.flopDrawMode);
  /** every card that is physically out of the deck: board, dead cards and hero's hole cards (in both modes) */
  const known = [...new Set([...snap.board, ...session.deadCards, ...session.heroCards])];
  const boardEvents = activeEvents(session).filter((e): e is Extract<HandEvent, { kind: 'board' }> => e.kind === 'board');
  /** every card in use anywhere in this line of the hand (all streets, also later ones), plus dead and hero cards */
  const allUsed = [...new Set([...boardEvents.flatMap((e) => e.cards), ...session.deadCards, ...session.heroCards])];
  /** board events that come after the step being viewed (the hand was already dealt further, and we stepped back) */
  const laterBoards = activeEvents(session).slice(snap.index + 1).filter((e): e is Extract<HandEvent, { kind: 'board' }> => e.kind === 'board');
  /** cards in use, not counting the cards of the board events about to be replaced */
  const usedExcept = (skip: { cards: number[] }[]) => allUsed.filter((c) => !skip.some((e) => e.cards.includes(c)));
  const streetOfBoard = (n: number) => (n === 0 ? 'flop' : n === 3 ? 'turn' : 'river');
  /** Stepped back before a street that is already dealt later in the timeline: offer to replace it instead of adding a second one. */
  const confirmReplace = (n: number) => {
    const evs = laterBoards.slice(0, n);
    let len = snap.board.length;
    const names = evs.map((e) => { const t = `${streetOfBoard(len)} ${e.cards.map(cardToPretty).join(' ')}`; len += e.cards.length; return t; });
    return uiConfirm(`This hand already has the ${names.join(' and the ')} later in the timeline. Replace ${evs.length > 1 ? 'them' : 'it'} with the new card${evs.length > 1 || snap.board.length === 0 ? 's' : ''}? The actions after ${evs.length > 1 ? 'them' : 'it'} are kept (and re-checked).`, { ok: 'Replace' });
  };
  const dealRandom = async () => {
    try {
      if (laterBoards.length) {
        const lb = laterBoards[0];
        if (!(await confirmReplace(1))) return;
        const ex = usedExcept([lb]);
        const cards = game.street === 'preflop' ? drawFlop({ exclude: ex, mode: flopMode }) : randomCards(1, ex);
        ws.replaceBoards([{ id: lb.id, cards }]);
        return;
      }
      const cards = game.street === 'preflop' ? drawFlop({ exclude: known, mode: flopMode }) : [drawNextCard(snap.board, known)];
      ws.insertEvent({ id: evId(), kind: 'board', cards });
    } catch (e) { void uiAlert((e as Error).message); }
  };
  /** If betting on this street is still open, ask to check/call it down first. Returns the closing events (or null if cancelled). */
  const closeFirst = async (what: string): Promise<{ events: HandEvent[]; game: GameState } | null> => {
    if (game.handOver) { await uiAlert('The hand is over (everyone else folded), so no more cards can be dealt. Step back in the timeline or start a new hand.'); return null; }
    if (game.roundComplete) return { events: [], game };
    const r = closeRound(game);
    if (r.game.handOver) { await uiAlert('Closing this betting round would end the hand.'); return null; }
    const ok = await uiConfirm(`Betting on the ${game.street} is not finished yet. To deal the ${what}, these actions will be added to the hand history: ${r.text.join(', ')}. Continue?`, { ok: 'Add and deal' });
    return ok ? r : null;
  };
  /** Dice: deal random cards up to `target` board cards, checking/calling each street down in between. */
  const rollTo = async (target: 3 | 4 | 5) => {
    try {
      if (snap.board.length >= target) return;
      if (game.handOver) { await uiAlert('The hand is over (everyone else folded), so no more cards can be dealt.'); return; }
      if (laterBoards.length) {
        // count the streets needed to reach `target`, replace the ones that already exist later in the timeline
        const need: { cnt: number }[] = [];
        for (let len = snap.board.length; len < target; len += len === 0 ? 3 : 1) need.push({ cnt: len === 0 ? 3 : 1 });
        const use = laterBoards.slice(0, need.length);
        if (!(await confirmReplace(use.length))) return;
        const ex = usedExcept(use);
        const ups = use.map((e, i) => {
          const cards = need[i].cnt === 3 ? drawFlop({ exclude: ex, mode: flopMode }) : randomCards(1, ex);
          ex.push(...cards);
          return { id: e.id, cards };
        });
        ws.replaceBoards(ups);
        if (need.length > use.length) await uiAlert(`Replaced the ${use.length > 1 ? 'cards' : streetOfBoard(snap.board.length)} already in the timeline. To deal the ${STREET_OF_LEN[target === 3 ? 0 : target - 1]}, go to the end of the hand (⏭) first.`);
        return;
      }
      const events: HandEvent[] = [];
      const said: string[] = [];
      let g = game;
      const board = [...snap.board];
      const exclude = [...known];
      while (board.length < target) {
        const r = closeRound(g);
        if (r.game.handOver) { await uiAlert('Closing the betting round would end the hand.'); return; }
        if (r.text.length) said.push(`${g.street}: ${r.text.join(', ')}`);
        events.push(...r.events);
        g = r.game;
        const cards = board.length === 0 ? drawFlop({ exclude, mode: flopMode }) : [drawNextCard(board, exclude)];
        events.push({ id: evId(), kind: 'board', cards });
        board.push(...cards);
        exclude.push(...cards);
        g = autoFolds(dealStreet(g, cards));
      }
      if (said.length && !(await uiConfirm(`Betting is still open. To deal the ${STREET_OF_LEN[target === 3 ? 0 : target - 1]}, these actions will be added to the hand history — ${said.join('; ')}. Continue?`, { ok: 'Add and deal' }))) return;
      ws.insertEvents(events);
    } catch (e) { void uiAlert((e as Error).message); }
  };
  const [pending, setPending] = useState<HandEvent[]>([]);
  /** board slot whose card is being changed by hand */
  const [swap, setSwap] = useState<number | null>(null);
  const replaceBoardCard = (slot: number, nc: number) => {
    const old = snap.board[slot];
    const ev = boardEvents.find((e) => e.cards.includes(old));
    if (!ev || old === nc) return;
    ws.replaceEvent(ev.id, { ...ev, cards: ev.cards.map((c) => (c === old ? nc : c)) });
  };
  const rerollCard = (slot: number) => {
    try { replaceBoardCard(slot, randomCards(1, allUsed)[0]); } catch (e) { void uiAlert((e as Error).message); }
  };
  const slotName = (i: number) => (i < 3 ? `flop card ${i + 1}` : i === 3 ? 'turn' : 'river');
  /** "+" on any empty board slot: open the picker for the next street (closing the betting round first if needed). */
  const plus = async () => {
    if (laterBoards.length) { setPending([]); setPick(true); return; }
    const r = await closeFirst(streetName);
    if (!r) return;
    setPending(r.events);
    setPick(true);
  };
  const texture = snap.board.length >= 3 ? classifyBoard(snap.board) : null;
  const lastCard = snap.board.length >= 4 ? classifyRunoutCard(snap.board.slice(0, -1), snap.board[snap.board.length - 1]) : null;
  const pots = sidePots(game);
  const actorInHand = legal ? game.players.find((p) => p.position === legal.position)?.inHand : false;

  const sizes: { label: string; to: number }[] = [];
  if (legal) {
    if (legal.canBet) for (const f of BET_PCTS) sizes.push({ label: `${Math.round(f * 100)}%`, to: Math.max(legal.minBetOrRaiseTo, game.pot * f) });
    if (legal.canRaise) {
      if (game.street === 'preflop' && game.currentBet <= Math.max(bb, session.config.straddle)) {
        for (const x of OPEN_X) sizes.push({ label: `${x}x`, to: x * game.currentBet });
      } else {
        for (const x of [2.5, 3, 4]) sizes.push({ label: `${x}x`, to: x * game.currentBet });
        for (const f of [0.5, 0.75, 1]) sizes.push({ label: `${Math.round(f * 100)}% pot`, to: game.currentBet + f * (game.pot + toCall) });
      }
    }
  }
  const valid = (to: number) => legal && to >= legal.minBetOrRaiseTo - 1e-9 && to <= legal.maxTo + 1e-9;

  return (
    <div className="col">
      <div className="row">
        <h3 style={{ margin: 0 }}>Board</h3>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className="col" style={{ gap: 2, alignItems: 'center' }}>
            <PlayingCard card={snap.board[i] ?? null} size="big"
              onClick={i >= snap.board.length ? () => void plus() : () => setSwap(i)}
              title={i >= snap.board.length ? `Choose the ${streetName} cards` : `Change the ${slotName(i)} (${cardToPretty(snap.board[i])}): pick a card`} />
            {i < snap.board.length && <button className="small" onClick={() => rerollCard(i)} title="Swap only this card for a random card from the remaining deck" aria-label={`Swap board card ${i + 1} for a random card`}>↻</button>}
          </span>
        ))}
        <span className="dice" aria-label="Random cards">
          <DieButton pips={3} short="flop" label="Random flop" disabled={snap.board.length >= 3 || game.handOver} onClick={() => void rollTo(3)}
            title={snap.board.length >= 3 ? 'Flop already dealt (edit it in the timeline)' : flopMode === 'deal' ? 'Random flop — real deal odds over the 22,100 flops, skipping known cards' : 'Random flop — each of the 1,755 flop classes equally likely'} />
          <DieButton pips={4} short="turn" label="Random turn" disabled={snap.board.length >= 4 || game.handOver} onClick={() => void rollTo(4)}
            title={snap.board.length >= 4 ? 'Turn already dealt' : 'Random turn (deals a random flop first if needed; open betting is checked/called down after you confirm)'} />
          <DieButton pips={5} short="river" label="Random river" disabled={snap.board.length >= 5 || game.handOver} onClick={() => void rollTo(5)}
            title={snap.board.length >= 5 ? 'River already dealt' : 'Random river (deals the missing streets first; open betting is checked/called down after you confirm)'} />
        </span>
        <span className="spacer" />
        {session.mode === 'actual' && session.heroCards.length === 2 && <span className="row"><span className="muted">Hero</span>{session.heroCards.map((c) => <PlayingCard key={c} card={c} />)}</span>}
      </div>
      {texture && (
        <div className="small muted">
          Texture: {texture.tags.join(' · ')}{texture.straightPossible ? ` · ${texture.straightCombosRanks} straight rank-holdings` : ''}{snap.board.length < 5 ? ` · next-card shift risk ${pct(texture.equityShiftRisk, 0)}` : ''}
          {lastCard && <> · last card: <b>{lastCard.tags.join(', ')}</b></>}
        </div>
      )}
      <div className="row">
        <Stat label="Pot" value={money(game.pot, cur)} />
        <Stat label="To call" value={money(toCall, cur)} />
        <Stat label="Eff. stack" value={`${money(eff, cur)}`} tip={`${(eff / bb).toFixed(1)} BB`} />
        <Stat label="SPR (street)" value={Number.isFinite(spr) ? spr.toFixed(2) : '∞'} tip="Effective stack ÷ pot at the start of this street" />
        {toCall > 0 && (rakeIfCalled > 0
          ? <Stat label="Pot odds (after rake)" value={`${potOddsRatio(game.pot - rakeIfCalled, toCall).toFixed(2)}:1`} tip={`(pot − rake) : call. Rake/drop if you call: ${money(rakeIfCalled, cur)}${snap.street === 'preflop' ? ' (assuming the hand sees a flop)' : ''}. Without rake: ${potOddsRatio(game.pot, toCall).toFixed(2)}:1`} />
          : <Stat label="Pot odds" value={`${potOddsRatio(game.pot, toCall).toFixed(2)}:1`} tip="No rake entered in Setup (Rake % / cap / drop)" />)}
        {toCall > 0 && (rakeIfCalled > 0
          ? <Stat label="Req. equity (after rake)" value={pct(requiredEquityRaked(game.pot, toCall, rakeIfCalled))} tip={`call ÷ (pot incl. bets + call − rake ${money(rakeIfCalled, cur)}). Without rake: ${pct(requiredEquity(game.pot, toCall))}. Rake = your Rake % of the pot up to the cap, plus the drop; no flop, no rake.`} />
          : <Stat label="Req. equity" value={pct(requiredEquity(game.pot, toCall))} tip="call ÷ (pot incl. bets + call). No rake entered in Setup (Rake % / cap / drop)." />)}
      </div>
      <details>
        <summary>Contributions & side pots</summary>
        <table className="t">
          <thead><tr><th>Pos</th><th className="num">Behind</th><th className="num">This street</th><th className="num">Total</th><th>Status</th></tr></thead>
          <tbody>{game.players.filter((p) => p.inHand || p.total > 0).map((p) => <tr key={p.position}><td>{p.position}{p.isHero ? ' (hero)' : ''}</td><td className="num">{money(p.stack, cur)}</td><td className="num">{money(p.committed, cur)}</td><td className="num">{money(p.total, cur)}</td><td>{p.folded ? 'folded' : p.allIn ? 'all-in' : ''}</td></tr>)}</tbody>
        </table>
        {pots.length > 1 && <div className="small">Side pots: {pots.map((p, i) => `#${i + 1} ${money(p.amount, cur)} (${p.eligible.join(', ')})`).join(' · ')}</div>}
      </details>
      {!ws.atEnd && <div className="notice info">Viewing step {ws.idx} of {ws.snaps.length - 1}. New actions are INSERTED here; later events are re-validated and recalculated.</div>}
      {game.handOver && <div className="notice info">Hand complete.</div>}
      {needStreet && <div className="row"><button className="primary" onClick={() => { setPending([]); setPick(true); }}>Deal {streetName}</button>
        <button onClick={() => void dealRandom()} title={game.street === 'preflop' ? (flopMode === 'deal' ? 'Uniform over the 22,100 flops, skipping known cards (Settings: real deal odds)' : 'Each of the 1,755 flop classes equally likely, skipping known cards (Settings)') : 'Uniform over the cards left in the deck'}>Deal random {streetName}</button><span className="muted">Betting round complete.</span></div>}
      {legal && (
        <div className="col">
          <div className="row">
            <b>{legal.position}{game.players.find((p) => p.position === legal.position)?.isHero ? ' (hero)' : ''} to act</b>
            {!actorInHand && <span className="warn small">not marked “in hand” — will auto-fold</span>}
            <Tip text="Actions are validated: turn order, minimum bet/raise and stack limits. Raise amounts are 'raise TO'." />
          </div>
          <div className="row">
            {legal.canFold && <button onClick={() => act('fold')}>Fold</button>}
            {legal.canCheck && <button onClick={() => act('check')}>Check</button>}
            {legal.canCall && <button onClick={() => act('call')}>Call {money(legal.callAmount, cur)}</button>}
            <button onClick={() => act('allin')}>All-in {money(legal.maxTo, cur)}</button>
          </div>
          {(legal.canBet || legal.canRaise) && (
            <div className="row">
              <span className="muted">{legal.canBet ? 'Bet' : 'Raise to'}:</span>
              {sizes.map((s) => (
                <button key={s.label} className="small" disabled={!valid(s.to)} onClick={() => act(legal.canBet ? 'bet' : 'raise', s.to)} title={money(s.to, cur)}>
                  {s.label} <span className="muted">{money(Math.round(s.to * 100) / 100, cur)}</span>
                </button>
              ))}
              <input type="number" placeholder={`${legal.canBet ? 'bet' : 'to'} ${cur}`} value={custom} onChange={(e) => setCustom(e.target.value)} style={{ width: 90 }} />
              <button className="small" disabled={!valid(Number(custom))} onClick={() => { act(legal.canBet ? 'bet' : 'raise', Number(custom)); setCustom(''); }}>Custom</button>
              <span className="muted small">min {money(legal.minBetOrRaiseTo, cur)}</span>
            </div>
          )}
        </div>
      )}
      {swap !== null && snap.board[swap] !== undefined && (
        <CardPicker count={1} title={`Change the ${slotName(swap)} (now ${cardToPretty(snap.board[swap])})`} used={allUsed} onClose={() => setSwap(null)}
          onDone={(cs) => { const slot = swap; setSwap(null); replaceBoardCard(slot, cs[0]); }} />
      )}
      {pick && (
        <CardPicker count={game.street === 'preflop' ? 3 : 1}
          title={laterBoards.length ? `Replace the ${streetName} ${laterBoards[0].cards.map(cardToPretty).join(' ')} (later actions are kept)` : `Deal ${streetName}`}
          used={laterBoards.length ? usedExcept([laterBoards[0]]) : known} onClose={() => { setPick(false); setPending([]); }}
          random={game.street === 'preflop' ? 'flop' : 'cards'} flopMode={flopMode}
          onDone={(cs) => {
            setPick(false);
            if (laterBoards.length) ws.replaceBoards([{ id: laterBoards[0].id, cards: cs }]);
            else ws.insertEvents([...pending, { id: evId(), kind: 'board', cards: cs }]);
            setPending([]);
          }} />
      )}
    </div>
  );
}
