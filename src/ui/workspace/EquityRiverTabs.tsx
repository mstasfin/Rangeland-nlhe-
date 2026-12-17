import { useMemo, useRef, useState } from 'react';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { runEquity, EquityJob } from '../../workers/client';
import { EquityRequest, EquityResult, EquityPlayer, estimateExactWork, requiredEquity, evCall } from '../../engine/equity';
import { effectiveWeights } from '../../engine/range';
import { maskFor, bucketsAt, nextDecision } from '../../engine/session';
import { riverAnalysis } from '../../engine/river';
import { effectiveStack, rakeFor } from '../../engine/game';
import { NUM_COMBOS, comboToPretty } from '../../engine/combos';
import { CardText, pct, num, money, Tip } from '../common';

export function EquityTab() {
  const app = useApp();
  const ws = useWS();
  const { snap, session } = ws;
  const live = Object.keys(snap.ranges).filter((p) => !snap.folded[p]);
  const heroPos = session.seats.find((s) => s.isHero)?.position ?? live[0];
  const villains = live.filter((p) => p !== heroPos);
  const [mode, setMode] = useState<'hvr' | 'rvr' | 'multi'>(session.mode === 'actual' && session.heroCards.length === 2 ? 'hvr' : 'rvr');
  const [a, setA] = useState(heroPos);
  const [b, setB] = useState(villains[0] ?? live[0]);
  const [method, setMethod] = useState<'auto' | 'exact' | 'montecarlo'>('auto');
  const [samples, setSamples] = useState(app.settings.mcSamples);
  const [seed, setSeed] = useState(app.settings.seed);
  const [prog, setProg] = useState<number | null>(null);
  const [res, setRes] = useState<{ r: EquityResult; names: string[]; key: string } | null>(null);
  const [err, setErr] = useState('');
  const job = useRef<EquityJob | null>(null);
  const eff = (p: string) => effectiveWeights(snap.ranges[p], maskFor(session, snap.board, p));
  const heroHand = session.heroCards.length === 2 ? (session.heroCards as [number, number]) : null;

  const build = (): { req: EquityRequest; names: string[]; overlayIdx: number; overlayPos: string } | null => {
    const base = { board: snap.board, dead: session.deadCards, method, samples, seed, exactLimit: app.settings.exactLimit };
    if (mode === 'hvr') {
      if (!heroHand) return null;
      return { req: { ...base, players: [{ kind: 'hand', cards: heroHand }, { kind: 'range', weights: eff(b) }] }, names: ['Hero', b], overlayIdx: 1, overlayPos: b };
    }
    if (mode === 'rvr') {
      const wa = session.mode === 'actual' && session.seats.find((s) => s.position === a)?.isHero ? effectiveWeights(snap.ranges[a], maskFor(session, snap.board, a)) : eff(a);
      return { req: { ...base, players: [{ kind: 'range', weights: wa }, { kind: 'range', weights: eff(b) }] }, names: [a, b], overlayIdx: ws.pos === a ? 0 : 1, overlayPos: ws.pos === a ? a : b };
    }
    const players: EquityPlayer[] = [heroHand && session.mode === 'actual' ? { kind: 'hand', cards: heroHand } : { kind: 'range', weights: eff(heroPos) }, ...villains.map((v) => ({ kind: 'range' as const, weights: eff(v) }))];
    return { req: { ...base, method: method === 'exact' ? 'montecarlo' : method, players }, names: [heroHand && session.mode === 'actual' ? 'Hero' : heroPos, ...villains], overlayIdx: 1 + Math.max(0, villains.indexOf(ws.pos)), overlayPos: villains.includes(ws.pos) ? ws.pos : villains[0] };
  };
  const built = build();
  const work = built ? estimateExactWork(built.req) : 0;

  const run = () => {
    if (!built) return;
    setErr(''); setRes(null); setProg(0);
    const j = runEquity(built.req, (f) => setProg(f));
    job.current = j;
    const key = `${ws.idx}:${built.overlayPos}`;
    j.promise.then((r) => {
      setRes({ r, names: built.names, key });
      setProg(null);
      ws.setEquity({ key, values: r.perCombo[built.overlayIdx], label: `${built.names.join(' vs ')} (${r.method})` });
      app.set({ viewPos: built.overlayPos });
    }).catch((e) => { setErr(e.message); setProg(null); });
  };
  const cancel = () => { job.current?.cancel(); setProg(null); setErr('Cancelled'); };

  const { game, legal } = nextDecision(snap);
  const toCall = legal?.callAmount ?? 0;
  const heroActs = legal && legal.position === heroPos;
  const hist = useMemo(() => {
    if (!ws.equity) return null;
    const bins = new Array(10).fill(0);
    let t = 0;
    for (let i = 0; i < NUM_COMBOS; i++) {
      const e = ws.equity.values[i];
      const w = ws.weights[i] * ws.mask[i];
      if (Number.isNaN(e) || !(w > 0)) continue;
      bins[Math.min(9, Math.floor(e * 10))] += w; t += w;
    }
    return t ? bins.map((x) => x / t) : null;
  }, [ws.equity, ws.weights, ws.mask]);

  return (
    <div className="col">
      <div className="row">
        <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="hvr">Hero hand vs range</option>
          <option value="rvr">Range vs range</option>
          <option value="multi">Multiway (hero vs all live)</option>
        </select>
        {mode === 'rvr' && <><select value={a} onChange={(e) => setA(e.target.value)}>{live.map((p) => <option key={p}>{p}</option>)}</select>vs</>}
        {mode !== 'multi' && <select value={b} onChange={(e) => setB(e.target.value)}>{live.filter((p) => mode === 'rvr' || p !== heroPos).map((p) => <option key={p}>{p}</option>)}</select>}
      </div>
      {mode === 'hvr' && !heroHand && <div className="notice">Enter hero cards in Setup.</div>}
      {mode === 'rvr' && a === b && <div className="notice">Choose two different players.</div>}
      <div className="row">
        <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
          <option value="auto">Auto (exact if ≤ {num(app.settings.exactLimit / 1e6, 0)}M work)</option>
          <option value="exact">Exact enumeration</option>
          <option value="montecarlo">Monte Carlo</option>
        </select>
        {(method === 'montecarlo' || mode === 'multi' || (method === 'auto' && work > app.settings.exactLimit)) && (
          <>
            <label>Samples</label><input type="number" value={samples} min={1000} step={10000} onChange={(e) => setSamples(Number(e.target.value))} style={{ width: 90 }} />
            <label>Seed</label><input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} style={{ width: 70 }} />
          </>
        )}
      </div>
      <div className="small muted">Exact work estimate: {work.toExponential(2)} runout×combo evaluations {mode === 'multi' ? '(multiway with ranges always uses Monte Carlo)' : work > app.settings.exactLimit && method === 'auto' ? '→ Monte Carlo' : '→ exact'}</div>
      <div className="row">
        <button className="primary" disabled={!built || prog !== null || (mode === 'rvr' && a === b)} onClick={run}>Calculate</button>
        {prog !== null && <><div className="progress grow"><div style={{ width: `${prog * 100}%` }} /></div><button onClick={cancel}>Cancel</button></>}
      </div>
      {err && <div className="err">{err}</div>}
      {res && (
        <div className="col">
          <table className="t">
            <thead><tr><th>Player</th><th className="num">Equity</th><th className="num">Win</th><th className="num">Tie</th>{res.r.stderr && <th className="num">±95%</th>}</tr></thead>
            <tbody>{res.names.map((n, i) => <tr key={i}><td>{n === 'Hero' ? <>Hero <CardText cards={session.heroCards} /></> : n}</td><td className="num">{pct(res.r.equity[i], 2)}</td><td className="num">{pct(res.r.win[i], 2)}</td><td className="num">{pct(res.r.tie[i], 2)}</td>{res.r.stderr && <td className="num">{pct(1.96 * res.r.stderr[i], 2)}</td>}</tr>)}</tbody>
          </table>
          <div className="small">{res.r.method === 'exact' ? <span className="ok">Exact enumeration over {res.r.trials.toLocaleString()} runouts, card removal and ties included.</span> : <span className="warn">Monte Carlo ESTIMATE: {res.r.trials.toLocaleString()} samples, seed {seed}, collision rejection {pct(res.r.rejectionRate ?? 0)}.</span>}</div>
          {mode === 'hvr' && heroActs && toCall > 0 && (
            <div className="kv">
              <span>Required equity</span><span>{pct(requiredEquity(game.pot, toCall))}</span>
              <span>EV(call) vs fold</span><span>{money(evCall(game.pot, toCall, res.r.equity[0], rakeFor(session.config, game.pot + toCall)), session.config.currency)} <Tip text="equity × (pot + call − rake) − call. Ignores future betting (not an equilibrium value)." /></span>
            </div>
          )}
        </div>
      )}
      {ws.equity && hist && (
        <div className="col">
          <div className="small muted">Equity distribution of {ws.pos}'s combos ({ws.equity.label}), weighted:</div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 60 }}>
            {hist.map((h, i) => <div key={i} title={`${i * 10}–${i * 10 + 10}%: ${pct(h)}`} style={{ flex: 1, height: `${h * 100}%`, background: `hsl(${i * 13}, 70%, 42%)`, minHeight: 1 }} />)}
          </div>
          <div className="row small muted"><span>0%</span><span className="spacer" /><span>100%</span></div>
        </div>
      )}
    </div>
  );
}

export function RiverTab() {
  const ws = useWS();
  const { snap, session } = ws;
  const cur = session.config.currency;
  const heroPos = session.seats.find((s) => s.isHero)?.position;
  const villain = ws.pos !== heroPos ? ws.pos : Object.keys(snap.ranges).find((p) => p !== heroPos) ?? ws.pos;
  const lastRiverBet = [...snap.game.history].reverse().find((h) => h.street === 'river' && (h.effective === 'bet' || h.effective === 'raise') && h.position === villain);
  const [pot, setPot] = useState<number>(lastRiverBet ? lastRiverBet.potBefore : snap.game.pot);
  const [bet, setBet] = useState<number>(lastRiverBet ? lastRiverBet.added : Math.round(snap.game.pot * 0.75));
  const [raiseTo, setRaiseTo] = useState<number>(Math.round((lastRiverBet ? lastRiverBet.added : snap.game.pot * 0.75) * 3));
  const [foldR, setFoldR] = useState(0.5);
  const heroIdx = snap.game.players.findIndex((p) => p.isHero);
  const allIn = heroIdx >= 0 ? effectiveStack(snap.game, heroIdx) : raiseTo * 2;
  const [foldA, setFoldA] = useState(0.6);
  const assign = useMemo(() => (snap.board.length === 5 ? bucketsAt(session, snap, villain, ws.opts) : null), [session, snap, villain, ws.opts]);
  if (snap.board.length !== 5) return <div className="muted">River analysis becomes available once the river is dealt.</div>;
  if (session.heroCards.length !== 2) return <div className="muted">Enter hero cards to analyse river decisions.</div>;
  let rep;
  try {
    rep = riverAnalysis({
      board: snap.board, hero: session.heroCards as [number, number], range: snap.ranges[villain], baseMask: ws.baseMask, assign,
      pot, bet, rake: rakeFor(session.config, pot + 2 * bet), raiseTo, foldToRaise: foldR, allInTo: allIn > bet ? allIn : undefined, foldToAllIn: foldA,
    });
  } catch (e) { return <div className="err">{(e as Error).message}</div>; }
  const losing = rep.perCombo.filter((x) => x.result === 'lose').sort((a, b) => b.weight - a.weight);
  const winning = rep.perCombo.filter((x) => x.result === 'win').sort((a, b) => b.weight - a.weight);
  return (
    <div className="col">
      <div className="small">Opponent: <b>{villain}</b>{lastRiverBet ? ` — range after the river ${lastRiverBet.effective}` : ' — no river bet recorded; enter a hypothetical bet'}. Hero <CardText cards={session.heroCards} />.</div>
      <div className="row">
        <label>Pot before bet</label><input type="number" value={pot} onChange={(e) => setPot(Number(e.target.value))} />
        <label>Bet</label><input type="number" value={bet} onChange={(e) => setBet(Number(e.target.value))} />
      </div>
      <div className="kv">
        <span>Value (beats hero)</span><span>{num(rep.beatsHero)} weighted combos</span>
        <span>Ties</span><span>{num(rep.tiesHero)}</span>
        <span>Bluffs (hero beats)</span><span>{num(rep.losesToHero)} — {pct(rep.bluffShare)} of range</span>
        <span>Value : bluff</span><span>{Number.isFinite(rep.valueToBluff) ? `${num(rep.valueToBluff)} : 1` : 'no bluffs'}</span>
        <span>Missed draws in range</span><span>{num(rep.missedDraws)} weighted</span>
        <span>Hero blocks</span><span>{num(rep.blockedValue)} value · {num(rep.blockedBluff)} bluff combos</span>
        <span>Required equity</span><span>{pct(rep.requiredEquity)} = {bet} / ({pot} + 2×{bet}) <Tip text="For a pure bluff-catcher this is also the bluff share needed to break even (ignoring ties, rake and further action)." /></span>
        <span>Actual equity</span><span className={rep.equity >= rep.requiredEquity ? 'ok' : 'err'}>{pct(rep.equity)} (exact vs each combo)</span>
      </div>
      <table className="t">
        <thead><tr><th>Option</th><th className="num">EV vs fold</th><th>Assumptions</th></tr></thead>
        <tbody>
          <tr><td>Fold</td><td className="num">{money(0, cur)}</td><td className="small">Baseline.</td></tr>
          <tr><td>Call</td><td className="num">{money(rep.evCall, cur)}</td><td className="small">eq × (pot + 2·bet − rake) − bet</td></tr>
          <tr><td>Raise to <input type="number" value={raiseTo} onChange={(e) => setRaiseTo(Number(e.target.value))} style={{ width: 70 }} /></td><td className="num">{rep.evRaise === null ? '—' : money(rep.evRaise, cur)}</td>
            <td className="small">Opponent folds <input type="number" min={0} max={100} value={Math.round(foldR * 100)} onChange={(e) => setFoldR(Number(e.target.value) / 100)} style={{ width: 50 }} />% (your assumption); calls with the strongest {pct(1 - foldR, 0)}; hero eq vs callers {rep.eqVsCallingRaise === null ? '—' : pct(rep.eqVsCallingRaise)}. Re-raises not modelled.</td></tr>
          <tr><td>All-in ({money(allIn, cur)})</td><td className="num">{rep.evAllIn === null ? '—' : money(rep.evAllIn, cur)}</td>
            <td className="small">Folds <input type="number" min={0} max={100} value={Math.round(foldA * 100)} onChange={(e) => setFoldA(Number(e.target.value) / 100)} style={{ width: 50 }} />%; eq vs callers {rep.eqVsCallingAllIn === null ? '—' : pct(rep.eqVsCallingAllIn)}.</td></tr>
        </tbody>
      </table>
      {rep.warnings.map((w) => <div key={w} className="warn">{w}</div>)}
      <details><summary>Value combos ({losing.length})</summary><div className="mono small">{losing.map((x) => `${comboToPretty(x.combo)} ${pct(x.weight, 0)}`).join(' · ')}</div></details>
      <details><summary>Bluff combos ({winning.length})</summary><div className="mono small">{winning.map((x) => `${comboToPretty(x.combo)} ${pct(x.weight, 0)}`).join(' · ')}</div></details>
      <div className="muted small">Simplified one-decision EV with explicit assumptions. It is not an equilibrium solution.</div>
    </div>
  );
}
