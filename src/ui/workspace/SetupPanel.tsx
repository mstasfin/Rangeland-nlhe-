import { useState } from 'react';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { POSITIONS, TableSize, GameConfig, rakeImpact } from '../../engine/game';
import { defaultSeats } from '../../engine/factory';
import { CardPicker, PlayingCard, Tip } from '../common';
import { tryParseRange } from '../../engine/parser';
import { WS } from './context';
import { useContext } from 'react';

export function SetupPanel() {
  const app = useApp();
  const ws = useContext(WS);
  const s = app.session!;
  const [pick, setPick] = useState<null | 'hero' | 'dead'>(null);
  const [open, setOpen] = useState(true);
  const cfg = s.config;
  const upd = (fn: (c: GameConfig) => void) => app.updateSession((x) => { fn(x.config); return x; });
  const boardCards = ws?.snaps[ws.snaps.length - 1]?.board ?? [];
  const setSize = (size: TableSize) => app.updateSession((x) => {
    const hero = x.seats.find((q) => q.isHero)?.position;
    const vill = x.seats.filter((q) => q.inHand && !q.isHero).map((q) => q.position);
    const pos = POSITIONS[size];
    x.config.tableSize = size;
    x.seats = defaultSeats(x.config, pos.includes(hero ?? '') ? hero! : 'BTN', vill.filter((v) => pos.includes(v)).length ? vill.filter((v) => pos.includes(v)) : ['BB']);
    return x;
  });

  return (
    <div className="col">
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>Game & players</h3>
        <button className="small" onClick={() => setOpen(!open)}>{open ? 'Collapse' : 'Expand'}</button>
      </div>
      <input value={s.name} onChange={(e) => app.updateSession((x) => ({ ...x, name: e.target.value }), { undoable: false })} aria-label="Hand name" />
      {open && (
        <>
          <div className="row">
            <label>Preset</label>
            <select value="" onChange={(e) => {
              const p = app.configs.find((c) => c.id === e.target.value);
              if (p) app.updateSession((x) => { x.config = { ...p }; if (p.tableSize !== x.config.tableSize) x.seats = defaultSeats(p, 'BTN', ['BB']); x.seats = x.seats.map((q) => ({ ...q, stack: p.defaultStack })); return x; });
            }}>
              <option value="">Load game preset…</option>
              {app.configs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="kv">
            <span>Casino</span><input value={cfg.casino} onChange={(e) => upd((c) => (c.casino = e.target.value))} />
            <span>Players</span>
            <select value={cfg.tableSize} onChange={(e) => setSize(Number(e.target.value) as TableSize)}>
              {[2, 6, 8, 9, 10].map((n) => <option key={n} value={n}>{n === 2 ? 'Heads-up' : `${n}-handed`}</option>)}
            </select>
            <span>Blinds</span>
            <span className="row"><input type="number" min={0} step="any" value={cfg.smallBlind} onChange={(e) => upd((c) => (c.smallBlind = Number(e.target.value)))} style={{ width: 60 }} />/<input type="number" min={0} step="any" value={cfg.bigBlind} onChange={(e) => upd((c) => (c.bigBlind = Number(e.target.value)))} style={{ width: 60 }} /></span>
            <span>Ante</span>
            <span className="row">
              <select value={cfg.anteType} onChange={(e) => upd((c) => (c.anteType = e.target.value as GameConfig['anteType']))}><option value="none">None</option><option value="each">Each player</option><option value="bigBlind">BB ante</option></select>
              {cfg.anteType !== 'none' && <input type="number" min={0} step="any" value={cfg.ante} onChange={(e) => upd((c) => (c.ante = Number(e.target.value)))} style={{ width: 60 }} />}
            </span>
            <span>Straddle</span><input type="number" min={0} step="any" value={cfg.straddle} onChange={(e) => upd((c) => (c.straddle = Number(e.target.value)))} title="0 = no straddle. The first seat posts it and acts last preflop." />
            <span>Rake %</span><input type="number" min={0} step="any" placeholder="enter" value={cfg.rakePercent ?? ''} onChange={(e) => upd((c) => (c.rakePercent = e.target.value === '' ? null : Number(e.target.value)))} />
            <span>Rake cap</span><input type="number" min={0} step="any" placeholder="enter" value={cfg.rakeCap ?? ''} onChange={(e) => upd((c) => (c.rakeCap = e.target.value === '' ? null : Number(e.target.value)))} />
            <span>Drop / hand</span><input type="number" min={0} step="any" placeholder="enter" value={cfg.drop ?? ''} onChange={(e) => upd((c) => (c.drop = e.target.value === '' ? null : Number(e.target.value)))} />
            <span>Verified</span><label><input type="checkbox" checked={cfg.rakeVerified} onChange={(e) => upd((c) => (c.rakeVerified = e.target.checked))} /> I verified the rake/drop at my table</label>
            <span>Currency</span><input value={cfg.currency} onChange={(e) => upd((c) => (c.currency = e.target.value))} style={{ width: 50 }} />
          </div>
          {(() => { const ri = rakeImpact(cfg); return (
            <div className="small muted" data-testid="rake-impact">
              {ri.frac > 0 ? <>{ri.text}. Used for pot odds / required equity, EV, the preflop range model (calls and limps ×{ri.callFactor.toFixed(2)}) and the chart recommendations.</> : 'No rake: pot odds and ranges ignore rake until you enter a Rake % and/or a Drop.'}
              {cfg.rakeCap && !cfg.rakePercent ? <span className="err"> A rake cap alone does nothing — enter the Rake % too.</span> : null}
              {' '}Rake = Rake % of the pot up to the cap, plus the drop; assumed only in pots that see a flop.
            </div>); })()}
          {!cfg.rakeVerified && <div className="notice">Rake/drop unverified. RangeLab never assumes casino rake: enter the structure posted at your table.</div>}
          <h4>Seats</h4>
          <table className="t">
            <thead><tr><th>Pos</th><th title="Participates in this hand">In</th><th>Hero</th><th>Stack</th><th>Profile</th></tr></thead>
            <tbody>
              {s.seats.map((q, i) => (
                <tr key={q.position}>
                  <td className="mono">{q.position}</td>
                  <td><input type="checkbox" checked={q.inHand} onChange={(e) => app.updateSession((x) => { x.seats[i].inHand = e.target.checked || x.seats[i].isHero; return x; })} aria-label={`${q.position} in hand`} /></td>
                  <td><input type="radio" name="hero" checked={q.isHero} onChange={() => app.updateSession((x) => { x.seats = x.seats.map((z, j) => ({ ...z, isHero: j === i, inHand: j === i ? true : z.inHand })); return x; })} aria-label={`${q.position} is hero`} /></td>
                  <td><input type="number" min={0} step="any" value={q.stack} onChange={(e) => app.updateSession((x) => { x.seats[i].stack = Number(e.target.value); return x; })} style={{ width: 58 }} /></td>
                  <td>
                    <select value={q.profileId} onChange={(e) => app.updateSession((x) => { x.seats[i].profileId = e.target.value; return x; })} style={{ maxWidth: 96 }}>
                      {app.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <label>Mode</label>
            <select value={s.mode} onChange={(e) => app.updateSession((x) => ({ ...x, mode: e.target.value as 'actual' | 'range' }))}>
              <option value="actual">A · Actual hand (hero cards are blockers)</option>
              <option value="range">B · Range vs range (hero cards ignored)</option>
            </select>
            <Tip text="Mode A removes hero's known cards from every opponent range. Mode B tracks a hypothetical hero range and never removes hero's actual cards." />
          </div>
          <div className="row">
            <label>Estimates</label>
            <select value={s.level} onChange={(e) => app.updateSession((x) => ({ ...x, level: e.target.value as 'low' | 'base' | 'high' }))}>
              <option value="low">Low</option><option value="base">Baseline</option><option value="high">High</option>
            </select>
            <Tip text="Which profile estimate (low / baseline / high) drives auto models. Compare to see how sensitive the range is to your assumptions." />
          </div>
          <div className="row">
            <label>Hero cards</label>
            {s.heroCards.length ? s.heroCards.map((c) => <PlayingCard key={c} card={c} onClick={() => setPick('hero')} />) : <><PlayingCard card={null} onClick={() => setPick('hero')} /><PlayingCard card={null} onClick={() => setPick('hero')} /></>}
            {s.heroCards.length > 0 && <button className="small" onClick={() => app.updateSession((x) => ({ ...x, heroCards: [] }))}>Clear</button>}
          </div>
          <div className="row">
            <label>Dead cards</label>
            {s.deadCards.map((c) => <PlayingCard key={c} card={c} size="sm" />)}
            <button className="small" onClick={() => setPick('dead')}>Edit exposed cards</button>
            <Tip text="Only cards you actually SAW (exposed/shown). Unknown folded cards are never treated as dead." />
          </div>
          <details>
            <summary>Starting ranges (optional)</summary>
            {s.seats.filter((q) => q.inHand).map((q) => <StartRange key={q.position} pos={q.position} />)}
            <div className="muted small">Default: every hand possible; preflop actions narrow it. Set a starting range to skip preflop modelling.</div>
          </details>
          <textarea rows={2} placeholder="Notes" value={s.notes} onChange={(e) => app.updateSession((x) => ({ ...x, notes: e.target.value }), { undoable: false })} />
        </>
      )}
      {pick === 'hero' && (
        <CardPicker count={2} title="Hero cards" used={[...boardCards, ...s.deadCards]} initial={[]} onClose={() => setPick(null)}
          onDone={(cs) => { app.updateSession((x) => ({ ...x, heroCards: cs })); setPick(null); }} />
      )}
      {pick === 'dead' && (
        <CardPicker count={8} upTo random="none" title="Known exposed / dead cards" used={[...boardCards, ...(s.mode === 'actual' ? s.heroCards : [])]} initial={s.deadCards} onClose={() => setPick(null)}
          onDone={(cs) => { app.updateSession((x) => ({ ...x, deadCards: cs })); setPick(null); }} />
      )}
    </div>
  );
}

function StartRange({ pos }: { pos: string }) {
  const app = useApp();
  const s = app.session!;
  const [text, setText] = useState(s.startingRanges[pos] ?? '');
  const parsed = text.trim() ? tryParseRange(text) : null;
  return (
    <div className="col" style={{ marginTop: 4 }}>
      <label className="mono">{pos}</label>
      <div className="row">
        <input className="grow" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. 22+,A2s+,KTs+ (empty = all hands)" />
        <select value="" onChange={(e) => setText(app.presets.find((p) => p.id === e.target.value)?.notation ?? text)} style={{ maxWidth: 90 }}>
          <option value="">Preset…</option>
          {app.presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button className="small" disabled={!!parsed && !parsed.ok} onClick={() => app.updateSession((x) => { if (text.trim()) x.startingRanges[pos] = text.trim(); else delete x.startingRanges[pos]; return x; })}>Apply</button>
      </div>
      {parsed && !parsed.ok && <span className="err small">{parsed.error}</span>}
    </div>
  );
}

export { useWS };
