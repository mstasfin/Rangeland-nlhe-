import { useState } from 'react';
import { useWS } from './context';
import { nextDecision } from '../../engine/session';
import { effectiveStack, sidePots, sprAtStreetStart, ActionType } from '../../engine/game';
import { requiredEquity, potOddsRatio } from '../../engine/equity';
import { classifyBoard, classifyRunoutCard } from '../../engine/board';
import { evId } from '../../engine/factory';
import { drawFlop, drawNextCard } from '../../engine/flops';
import { useApp } from '../../store/app';
import { uiAlert } from '../dialogs';
import { CardPicker, PlayingCard, Stat, money, pct, Tip } from '../common';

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
  const needStreet = game.roundComplete && !game.handOver;
  const streetName = game.street === 'preflop' ? 'flop' : game.street === 'flop' ? 'turn' : 'river';
  const act = (type: ActionType, amount?: number) => {
    if (!legal) return;
    ws.insertEvent({ id: evId(), kind: 'action', position: legal.position, type, amount: amount === undefined ? undefined : Math.round(amount * 100) / 100 });
  };
  const flopMode = useApp((a) => a.settings.flopDrawMode);
  /** every card that is physically out of the deck: board, dead cards and hero's hole cards (in both modes) */
  const known = [...new Set([...snap.board, ...session.deadCards, ...session.heroCards])];
  const dealRandom = () => {
    try {
      const cards = game.street === 'preflop' ? drawFlop({ exclude: known, mode: flopMode }) : [drawNextCard(snap.board, known)];
      ws.insertEvent({ id: evId(), kind: 'board', cards });
    } catch (e) { void uiAlert((e as Error).message); }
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
        {[0, 1, 2, 3, 4].map((i) => <PlayingCard key={i} card={snap.board[i] ?? null} size="big" onClick={i === snap.board.length && needStreet ? () => setPick(true) : undefined} title={i === snap.board.length && needStreet ? `Deal ${streetName}` : undefined} />)}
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
        {toCall > 0 && <Stat label="Pot odds" value={`${potOddsRatio(game.pot, toCall).toFixed(2)}:1`} />}
        {toCall > 0 && <Stat label="Req. equity" value={pct(requiredEquity(game.pot, toCall))} tip="call ÷ (pot incl. bets + call), ignoring rake" />}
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
      {needStreet && <div className="row"><button className="primary" onClick={() => setPick(true)}>Deal {streetName}</button>
        <button onClick={dealRandom} title={game.street === 'preflop' ? (flopMode === 'deal' ? 'Uniform over the 22,100 flops, skipping known cards (Settings: real deal odds)' : 'Each of the 1,755 flop classes equally likely, skipping known cards (Settings)') : 'Uniform over the cards left in the deck'}>Random {streetName}</button><span className="muted">Betting round complete.</span></div>}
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
      {pick && (
        <CardPicker count={game.street === 'preflop' ? 3 : 1} title={`Deal ${streetName}`} used={known} onClose={() => setPick(false)}
          random={game.street === 'preflop' ? 'flop' : 'cards'} flopMode={flopMode}
          onDone={(cs) => { setPick(false); ws.insertEvent({ id: evId(), kind: 'board', cards: cs }); }} />
      )}
    </div>
  );
}
