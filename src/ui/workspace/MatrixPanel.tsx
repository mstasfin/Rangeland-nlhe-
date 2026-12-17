import { useState } from 'react';
import { uiConfirm, uiPrompt } from '../dialogs';
import { useApp, ColorMode } from '../../store/app';
import { useWS } from './context';
import { RangeMatrix, MatrixLegend } from '../RangeMatrix';
import { rangeStats, effectiveWeights, totalWeight } from '../../engine/range';
import { CLASS_COMBOS, CLASS_NAMES } from '../../engine/combos';
import { rangeToNotation } from '../../engine/parser';
import { evId, uid } from '../../engine/factory';
import { Tip, pct } from '../common';

const MODES: [ColorMode, string][] = [['weight', 'Weight'], ['bucket', 'Buckets'], ['action', 'Action freq'], ['equity', 'Equity'], ['blockers', 'Blockers']];

export function MatrixPanel() {
  const app = useApp();
  const ws = useWS();
  const [multi, setMulti] = useState(false);
  const [scale, setScale] = useState(0.5);
  const tracked = Object.keys(ws.snap.ranges);
  const st = rangeStats(ws.weights, ws.mask);
  const initial = ws.snaps[0].ranges[ws.pos];
  const retained = totalWeight(effectiveWeights(ws.weights, ws.mask)) / Math.max(1e-12, totalWeight(effectiveWeights(initial, ws.mask)));
  const sel = app.selClasses;
  const selCombos = sel.flatMap((c) => CLASS_COMBOS[c]).filter((i) => ws.mask[i]);
  const selWeight = selCombos.reduce((s, i) => s + ws.weights[i], 0);
  const onSelect = (classes: number[], how: 'replace' | 'add' | 'toggle') => {
    const cur = new Set(app.selClasses);
    if (how === 'replace') app.set({ selClasses: classes, selCombo: null });
    else if (how === 'add') { classes.forEach((c) => cur.add(c)); app.set({ selClasses: [...cur] }); }
    else { classes.forEach((c) => (cur.has(c) ? cur.delete(c) : cur.add(c))); app.set({ selClasses: [...cur] }); }
  };
  const edit = async (factor: number, reason: string) => {
    if (!selCombos.length) return;
    if (factor === 0 && !(await uiConfirm(`Permanently set ${selCombos.length} combos (${sel.map((c) => CLASS_NAMES[c]).join(', ')}) to weight 0 for ${ws.pos}? This is recorded in the hand history and can be undone.`, { ok: 'Remove', danger: true }))) return;
    ws.insertEvent({ id: evId(), kind: 'rangeEdit', position: ws.pos, factor: selCombos.map((i) => [i, factor]), reason });
  };
  const isHero = ws.session.seats.find((s) => s.position === ws.pos)?.isHero;
  return (
    <div className="col">
      <div className="row">
        <div className="tabs" style={{ margin: 0, border: 'none' }}>
          {tracked.map((p) => {
            const hero = ws.session.seats.find((s) => s.position === p)?.isHero;
            return <button key={p} className={p === ws.pos ? 'active' : ''} onClick={() => app.set({ viewPos: p, selCombo: null })}>{p}{hero ? (ws.session.mode === 'actual' ? ' (hero, perceived)' : ' (hero range)') : ''}{ws.snap.folded[p] ? ' ✕' : ''}</button>;
          })}
        </div>
        <span className="spacer" />
        <select value={app.colorMode} onChange={(e) => app.set({ colorMode: e.target.value as ColorMode })} aria-label="Color mode">
          {MODES.map(([m, l], i) => <option key={m} value={m}>{i + 1}. {l}</option>)}
        </select>
      </div>
      {isHero && ws.session.mode === 'actual' && <div className="notice info small">This is how the hero's range looks from the opponent's perspective (tracked from hero's actions). It is used as the counter-range for bucketing opponent hands. Hero's real cards are never removed from it.</div>}
      <div className="row">
        <span className="stat"><b>{st.rawCombos}</b><span>raw combos</span></span>
        <span className="stat"><b>{st.weightedCombos.toFixed(1)}</b><span>weighted</span></span>
        <span className="stat" title="Weighted combos ÷ 1,326"><b>{pct(st.percentOfAllHands)}</b><span>of all hands</span></span>
        <span className="stat"><b>{st.possibleCombos}</b><span>possible</span></span>
        <span className="stat" title="Current weighted combos ÷ weighted combos at hand start (both after card removal)"><b>{pct(retained)}</b><span>retained</span></span>
      </div>
      {app.colorMode === 'equity' && !ws.equity && <div className="notice small">No equity overlay for this step yet: run “Equity → Hand vs range” or “Range vs range” in the Tools panel.</div>}
      {app.colorMode === 'bucket' && !ws.assignments && <div className="notice small">Buckets need a board (flop or later).</div>}
      <RangeMatrix
        weights={ws.weights} mask={ws.mask} mode={app.colorMode} assignments={ws.assignments} actionFactor={ws.actionFactor}
        equity={ws.equity?.values} baseMask={ws.baseMask} filterMatch={ws.filterMatch} hideFiltered={app.hideFiltered}
        selected={app.selClasses} onSelect={onSelect} multi={multi} label={`${ws.pos} range`}
        onInspectCombo={(c) => app.set({ selCombo: c })}
        board={ws.snap.board}
        preflopWeights={(() => { for (let k = ws.idx; k >= 0; k--) if (ws.snaps[k].board.length === 0) return ws.snaps[k].ranges[ws.pos] ?? null; return null; })()}
        history={ws.snaps.map((sn, k) => ({ sn, k })).filter(({ sn, k }) => k === 0 || k === ws.idx || k === ws.snaps.length - 1 || sn.changes.some((c) => c.position === ws.pos)).map(({ sn, k }) => ({ idx: k, label: k === 0 ? 'Start of hand' : sn.label, street: sn.street, weights: sn.ranges[ws.pos] }))}
        historyIdx={ws.idx}
        onJump={(k) => app.set({ cursor: k >= ws.snaps.length - 1 ? null : k })}
      />
      <MatrixLegend mode={app.colorMode} />
      <div className="row">
        <label><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> Multi-select (touch)</label>
        <label><input type="checkbox" checked={app.settings.comboPopup} onChange={(e) => app.setSettings({ comboPopup: e.target.checked })} /> Combo pop-up</label>
        <Tip text="Click a cell to see its combos in a pop-up (and select it); drag across cells to add; Shift/Ctrl-click (or Multi-select) toggles. Keys 1–5 switch color mode." />
        <span className="spacer" />
        {sel.length > 0 && <span className="small">{sel.length} cell(s) · {selCombos.length} possible combos · {selWeight.toFixed(2)} weighted</span>}
        {sel.length > 0 && <button className="small" onClick={() => app.set({ selClasses: [], selCombo: null })}>Clear selection</button>}
      </div>
      {sel.length > 0 && (
        <div className="row">
          <span className="muted small">Commit change to selection (recorded as a hand event):</span>
          <button className="small danger" onClick={() => edit(0, `Removed ${sel.map((c) => CLASS_NAMES[c]).join(', ')}`)}>Remove (×0)</button>
          <input type="number" min={0} max={1} step={0.05} value={scale} onChange={(e) => setScale(Number(e.target.value))} style={{ width: 60 }} />
          <button className="small" onClick={() => edit(Math.max(0, Math.min(1, scale)), `Scaled ${sel.map((c) => CLASS_NAMES[c]).join(', ')} ×${scale}`)}>Scale ×{scale}</button>
        </div>
      )}
      <div className="row">
        <button className="small" onClick={async () => {
          const name = await uiPrompt('Save this range snapshot to the Range Library as:', `${ws.session.name} — ${ws.pos} — ${ws.snap.label}`);
          if (!name) return;
          app.savePreset({ id: uid(), name, notation: rangeToNotation(effectiveWeights(ws.weights, ws.mask)), source: 'user', category: 'Snapshot', description: `Saved from hand "${ws.session.name}", step ${ws.idx}: ${ws.snap.label}`, createdAt: Date.now() });
          app.notify('Snapshot saved to Range Library');
        }}>Save snapshot to library</button>
        <button className="small" onClick={() => { navigator.clipboard?.writeText(rangeToNotation(effectiveWeights(ws.weights, ws.mask))); app.notify('Range notation copied'); }}>Copy notation</button>
      </div>
    </div>
  );
}
