import { useRef, useState } from 'react';
import { useApp } from '../../store/app';
import { drawFlop, drawBoardTo } from '../../engine/flops';
import { runEquity, EquityJob } from '../../workers/client';
import { EquityPlayer, EquityResult, requiredEquity, breakEvenFoldEquity, evBluff, estimateExactWork } from '../../engine/equity';
import { parseCards, Card } from '../../engine/cards';
import { parseRange } from '../../engine/parser';
import { CardPicker, PlayingCard, pct, Tip, DieButton } from '../common';

interface Row { kind: 'hand' | 'range'; text: string }

export function EquityCalc() {
  const app = useApp();
  const [rows, setRows] = useState<Row[]>([{ kind: 'hand', text: 'AsQc' }, { kind: 'range', text: '22+,A2s+,K9s+,QTs+,JTs,AJo+,KQo' }]);
  const [board, setBoard] = useState<Card[]>([]);
  const [dead, setDead] = useState<Card[]>([]);
  const [pick, setPick] = useState<null | 'board' | 'dead'>(null);
  const [method, setMethod] = useState<'auto' | 'exact' | 'montecarlo'>('auto');
  const [samples, setSamples] = useState(app.settings.mcSamples);
  const [seed, setSeed] = useState(app.settings.seed);
  const [prog, setProg] = useState<number | null>(null);
  const [res, setRes] = useState<EquityResult | null>(null);
  const [err, setErr] = useState('');
  const job = useRef<EquityJob | null>(null);
  const [pot, setPot] = useState(100), [bet, setBet] = useState(75), [bluff, setBluff] = useState(66);

  let players: EquityPlayer[] | null = null;
  let buildErr = '';
  try {
    players = rows.map((r) => {
      if (r.kind === 'hand') { const c = parseCards(r.text); if (c.length !== 2) throw new Error(`"${r.text}" must be exactly two cards`); return { kind: 'hand', cards: c as [Card, Card] }; }
      return { kind: 'range', weights: parseRange(r.text) };
    });
  } catch (e) { buildErr = (e as Error).message; }
  /** hole cards of every player given as an exact hand: never dealt to the board */
  const holeCards = (players ?? []).flatMap((p) => (p.kind === 'hand' ? p.cards : []));
  const randomBoard = (target: 3 | 4 | 5) => {
    try {
      setErr('');
      setBoard(target === 3 ? drawFlop({ exclude: [...dead, ...holeCards], mode: app.settings.flopDrawMode }) : drawBoardTo(board.length >= 3 ? board.slice(0, target - 1) : [], target, { exclude: [...dead, ...holeCards], mode: app.settings.flopDrawMode }));
      setRes(null);
    } catch (e) { setErr((e as Error).message); }
  };
  const req = players ? { board, dead, players, method, samples, seed, exactLimit: app.settings.exactLimit } : null;
  const run = () => {
    if (!req) return;
    setErr(''); setRes(null); setProg(0);
    const j = runEquity(req, setProg);
    job.current = j;
    j.promise.then((r) => { setRes(r); setProg(null); }).catch((e) => { setErr(e.message); setProg(null); });
  };
  return (
    <div className="col" style={{ maxWidth: 900 }}>
      <h2>Equity calculator</h2>
      <div className="panel col">
        {rows.map((r, i) => (
          <div key={i} className="row">
            <b style={{ width: 70 }}>Player {i + 1}</b>
            <select value={r.kind} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, kind: e.target.value as Row['kind'] } : x)))}><option value="hand">Hand</option><option value="range">Range</option></select>
            <input className="grow" value={r.text} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} placeholder={r.kind === 'hand' ? 'AsKd' : '22+,A2s+,…'} />
            {r.kind === 'range' && <select value="" onChange={(e) => { const p = app.presets.find((x) => x.id === e.target.value); if (p) setRows(rows.map((x, j) => (j === i ? { ...x, text: p.notation } : x))); }} style={{ maxWidth: 120 }}><option value="">Library…</option>{app.presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
            {rows.length > 2 && <button className="small" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>}
          </div>
        ))}
        <div className="row">
          {rows.length < 6 && <button onClick={() => setRows([...rows, { kind: 'range', text: 'any' }])}>+ Player</button>}
          <span className="muted">Board</span>{[0, 1, 2, 3, 4].map((i) => <PlayingCard key={i} card={board[i] ?? null} size="sm" onClick={() => setPick('board')} />)}
          <button className="small" onClick={() => setBoard([])}>Clear</button>
          <span className="dice">
            <DieButton pips={3} short="flop" label="Random flop" onClick={() => randomBoard(3)} title={app.settings.flopDrawMode === 'deal' ? 'New random flop — real deal odds, all 22,100 flops equally likely, skipping known cards' : 'New random flop — each of the 1,755 flop classes equally likely'} />
            <DieButton pips={4} short="turn" label="Random turn" onClick={() => randomBoard(4)} title={board.length >= 4 ? 'New random turn (keeps the flop)' : 'Random turn (deals a random flop first if there is none)'} />
            <DieButton pips={5} short="river" label="Random river" onClick={() => randomBoard(5)} title={board.length >= 5 ? 'New random river (keeps flop and turn)' : 'Random river (fills any missing streets first)'} />
          </span>
          <span className="muted">Dead</span>{dead.map((c) => <PlayingCard key={c} card={c} size="sm" />)}<button className="small" onClick={() => setPick('dead')}>Edit</button>
        </div>
        <div className="row">
          <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)}><option value="auto">Auto</option><option value="exact">Exact</option><option value="montecarlo">Monte Carlo</option></select>
          <label>Samples</label><input type="number" value={samples} onChange={(e) => setSamples(Number(e.target.value))} style={{ width: 90 }} />
          <label>Seed</label><input type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} style={{ width: 70 }} />
          {req && <span className="small muted">exact work ≈ {estimateExactWork(req).toExponential(1)}</span>}
        </div>
        <div className="row">
          <button className="primary" disabled={!req || prog !== null || board.length === 1 || board.length === 2} onClick={run}>Calculate</button>
          {prog !== null && <><div className="progress grow"><div style={{ width: `${prog * 100}%` }} /></div><button onClick={() => { job.current?.cancel(); setProg(null); }}>Cancel</button></>}
        </div>
        {(board.length === 1 || board.length === 2) && <div className="warn small">Board needs 0, 3, 4 or 5 cards.</div>}
        {buildErr && <div className="err">{buildErr}</div>}
        {err && <div className="err">{err}</div>}
        {res && (
          <>
            <table className="t">
              <thead><tr><th>Player</th><th className="num">Equity</th><th className="num">Win</th><th className="num">Tie</th>{res.stderr && <th className="num">±95%</th>}</tr></thead>
              <tbody>{rows.map((r, i) => <tr key={i}><td className="mono">{r.text.length > 40 ? r.text.slice(0, 40) + '…' : r.text}</td><td className="num">{pct(res.equity[i], 2)}</td><td className="num">{pct(res.win[i], 2)}</td><td className="num">{pct(res.tie[i], 2)}</td>{res.stderr && <td className="num">{pct(1.96 * res.stderr[i], 2)}</td>}</tr>)}</tbody>
            </table>
            <div className="small">{res.method === 'exact' ? <span className="ok">Exact enumeration ({res.trials.toLocaleString()} runouts).</span> : <span className="warn">Monte Carlo estimate ({res.trials.toLocaleString()} samples, seed {seed}). Rerun with the same seed to reproduce.</span>}</div>
          </>
        )}
      </div>
      <div className="grid2">
        <div className="panel col">
          <h3>Pot odds <Tip text="Required equity = call ÷ (pot after the bet + call). Ignores rake and future betting." /></h3>
          <div className="row"><label>Pot before bet</label><input type="number" value={pot} onChange={(e) => setPot(Number(e.target.value))} /><label>Bet</label><input type="number" value={bet} onChange={(e) => setBet(Number(e.target.value))} /></div>
          <div>Required equity: <b>{pct(requiredEquity(pot + bet, bet))}</b> = {bet} / ({pot} + {bet} + {bet}). Pot odds {((pot + bet) / Math.max(1e-9, bet)).toFixed(2)} : 1.</div>
          <div className="small muted">Pure bluff-catcher: break-even bluff share = required equity.</div>
        </div>
        <div className="panel col">
          <h3>Bluff break-even</h3>
          <div className="row"><label>Pot</label><input type="number" value={pot} onChange={(e) => setPot(Number(e.target.value))} /><label>Bluff size</label><input type="number" value={bluff} onChange={(e) => setBluff(Number(e.target.value))} /></div>
          <div>Required fold equity: <b>{pct(breakEvenFoldEquity(bluff, pot))}</b> = {bluff} / ({bluff} + {pot}).</div>
          <div className="small">EV at 50% folds (bluff never wins when called): {evBluff(0.5, pot, bluff).toFixed(2)}</div>
          <div className="small muted">Simplified: assumes the bluff has zero equity when called and no raises.</div>
        </div>
      </div>
      {pick && <CardPicker count={pick === 'board' ? 5 : 8} upTo random={pick === 'board' ? 'board' : 'none'} flopMode={app.settings.flopDrawMode} title={pick === 'board' ? 'Board (0, 3, 4 or 5 cards)' : 'Dead cards'} used={pick === 'board' ? [...dead, ...holeCards] : [...board, ...holeCards]} initial={pick === 'board' ? board : dead} onClose={() => setPick(null)} onDone={(c) => { if (pick === 'board') setBoard(c); else setDead(c); setPick(null); }} />}
    </div>
  );
}
