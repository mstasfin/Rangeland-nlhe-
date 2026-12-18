import { useEffect, useMemo, useRef, useState } from 'react';
import { runEquity } from '../../workers/client';
import { maskFor } from '../../engine/session';
import type { EquityPlayer } from '../../engine/equity';
import { uiConfirm, uiPrompt } from '../dialogs';
import { useApp, ColorMode } from '../../store/app';
import { useWS } from './context';
import { RangeMatrix, MatrixLegend } from '../RangeMatrix';
import { rangeStats, effectiveWeights, totalWeight } from '../../engine/range';
import { CLASS_COMBOS, CLASS_NAMES } from '../../engine/combos';
import { rangeToNotation, tryParseRange } from '../../engine/parser';
import { drillAll, drillMatches } from '../../engine/drillBuckets';
import { hlName, keyColor, hlColor } from '../drillColors';
import { DRILL_PARENTS } from '../../engine/drillBuckets';
import { strengthAll, strengthMatches } from '../../engine/strength';
import { StrengthPanel } from './StrengthPanel';
import { PreflopChartEditor } from './PreflopChartEditor';
import { ProfileQuickSelect } from './ProfileQuickSelect';
import { preflopSpot, type ChartNode } from '../../engine/preflopCharts';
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
  // ---- Equity colour mode: computed automatically for the viewed seat ----
  const [eqProg, setEqProg] = useState<number | null>(null);
  const [eqErr, setEqErr] = useState('');
  const eqPlan = useMemo(() => {
    if (app.colorMode !== 'equity') return null;
    const s = ws.session, snap = ws.snap;
    const live = Object.keys(snap.ranges).filter((p) => !snap.folded[p]);
    const opps = live.filter((p) => p !== ws.pos);
    if (!opps.length) return { error: `${ws.pos} has no opponent left in the hand.` };
    const heroSeat = s.seats.find((x) => x.isHero);
    const heroHand = s.mode === 'actual' && s.heroCards.length === 2 && heroSeat && heroSeat.position !== ws.pos ? (s.heroCards as [number, number]) : null;
    const me: EquityPlayer = { kind: 'range', weights: effectiveWeights(ws.weights, ws.mask) };
    const players: EquityPlayer[] = heroHand
      ? [me, { kind: 'hand', cards: heroHand }]
      : [me, ...opps.map((o) => ({ kind: 'range' as const, weights: effectiveWeights(snap.ranges[o], maskFor(s, snap.board, o)) }))];
    const label = heroHand ? `${ws.pos}'s combos vs hero's hand` : `${ws.pos}'s combos vs ${opps.join(' + ')}'s range${opps.length > 1 ? 's' : ''}`;
    let sum = 0;
    for (const pl of players) if (pl.kind === 'range') for (let i = 0; i < 1326; i++) sum += pl.weights[i] * ((i % 97) + 1);
    const sig = `${snap.board.join(',')}|${s.deadCards.join(',')}|${heroHand?.join(',') ?? ''}|${players.length}|${sum.toFixed(6)}`;
    return { players, label, sig };
  }, [app.colorMode, ws.session, ws.snap, ws.pos, ws.weights, ws.mask]);
  const eqValid = !!ws.equity && (!ws.equity.sig || ws.equity.sig === (eqPlan && 'sig' in eqPlan ? eqPlan.sig : ''));
  useEffect(() => {
    if (!eqPlan || !('players' in eqPlan) || eqValid) return;
    setEqErr(''); setEqProg(0);
    const key = `${ws.idx}:${ws.pos}`;
    const job = runEquity({ board: ws.snap.board, dead: ws.session.deadCards, players: eqPlan.players!, method: 'auto', samples: Math.min(app.settings.mcSamples, 150000), seed: app.settings.seed, exactLimit: app.settings.exactLimit }, setEqProg);
    let live = true;
    job.promise.then((r) => {
      if (!live) return;
      ws.setEquity({ key, values: r.perCombo[0], label: `${eqPlan.label} (${r.method === 'exact' ? 'exact' : `Monte Carlo, ${r.trials.toLocaleString()} deals`})`, sig: eqPlan.sig });
      setEqProg(null);
    }).catch((e) => { if (live && e.message !== 'Cancelled') setEqErr(e.message); if (live) setEqProg(null); });
    return () => { live = false; job.cancel(); };
  }, [eqPlan, eqValid]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasHeroCards = ws.session.mode === 'actual' && ws.session.heroCards.length === 2;
  // ---- bucket / sub-bucket highlight (set from the Buckets tab) ----
  const hl = app.highlight && app.highlight.pos === ws.pos && app.highlight.keys.length ? app.highlight.keys : null;
  const hlData = useMemo(() => {
    if (!hl) return null;
    const drill = drillAll(ws.snap.board);
    const strength = hl.some((k) => k.startsWith('z:')) ? strengthAll(ws.snap.board) : null;
    const out: (string | null)[] = new Array(1326).fill(null);
    const counts: Record<string, { w: number; r: number }> = {};
    // a sub-bucket's own colour wins over its parent's when both are highlighted
    const order = [...hl].sort((a, b) => Number(a.startsWith('p:') || a.startsWith('e:')) - Number(b.startsWith('p:') || b.startsWith('e:')));
    for (let i = 0; i < 1326; i++) {
      if (!ws.mask[i] || !(ws.weights[i] > 0)) continue; // only combos that are in this range
      for (const k of order) {
        const hit = k.startsWith('e:') ? ws.assignments?.[i]?.bucket === k.slice(2) : k.startsWith('z:') ? strengthMatches(strength, i, k) : drillMatches(drill?.[i] ?? null, k);
        if (hit) { out[i] = keyColor(k, hl); const c = counts[k] ?? (counts[k] = { w: 0, r: 0 }); if (ws.weights[i] > 0) { c.w += ws.weights[i]; c.r++; } break; }
      }
    }
    return { out, counts };
  }, [hl?.join(), ws.snap.board, ws.mask, ws.assignments, ws.weights]);
  // ---- "Buckets" colour mode: every combo in its own sub-bucket colour (parent colours only via a highlight) ----
  const subData = useMemo(() => {
    if (app.colorMode !== 'bucket' || hl || ws.snap.board.length < 3) return null;
    const drill = drillAll(ws.snap.board);
    if (!drill) return null;
    const out: (string | null)[] = new Array(1326).fill(null);
    const counts = new Map<string, { w: number; r: number; parent: number; order: number }>();
    for (let i = 0; i < 1326; i++) {
      const d = drill[i];
      if (!d || !ws.mask[i] || !(ws.weights[i] > 0)) continue;
      const k = d.tier ? `t:${d.tier.t}` : d.thick !== undefined ? `k:${d.thick}` : `l:${d.leaf}`;
      out[i] = hlColor(k);
      const c = counts.get(k) ?? { w: 0, r: 0, parent: d.parent, order: d.parent * 100 + (d.tier?.t ?? d.thick ?? d.leaf) };
      c.w += ws.weights[i]; c.r++;
      counts.set(k, c);
    }
    return { out, counts: [...counts.entries()].sort((a, b) => a[1].order - b[1].order) };
  }, [app.colorMode, hl?.join(), ws.snap.board, ws.mask, ws.weights]); // eslint-disable-line react-hooks/exhaustive-deps
  const comboColor = hlData?.out ?? subData?.out ?? null; // eslint-disable-line react-hooks/exhaustive-deps
  // ---- preflop chart editor (opens on the viewed seat and the situation it is in now, if preflop) ----
  const [chartAt, setChartAt] = useState<{ pos: string; node?: ChartNode; vs?: string; cls?: number } | null>(null);
  const openChart = (cls: number | null) => {
    let node: ChartNode | undefined, vs: string | undefined;
    if (ws.snap.street === 'preflop') { node = preflopSpot(ws.snap.game.history, ws.pos).node; vs = 'any'; }
    setChartAt({ pos: ws.pos, node, vs, cls: cls ?? undefined });
  };
  // ---- range editor for the selected seat ----
  const [draft, setDraft] = useState<Float64Array | null>(null);
  const [brush, setBrush] = useState(1);
  const [draftText, setDraftText] = useState('');
  const erase = useRef(false);
  const editing = draft !== null;
  const startEdit = () => { setDraft(new Float64Array(ws.weights)); setDraftText(rangeToNotation(ws.weights)); app.set({ selClasses: [], selCombo: null }); };
  const setD = (w: Float64Array) => { setDraft(w); setDraftText(rangeToNotation(w)); };
  const paintDraft = (cls: number, start: boolean) => {
    if (!draft) return;
    if (start) erase.current = brush > 0 && CLASS_COMBOS[cls].every((id) => Math.abs(draft[id] - brush) < 1e-9);
    const w = new Float64Array(draft);
    for (const id of CLASS_COMBOS[cls]) w[id] = erase.current ? 0 : brush;
    setD(w);
  };
  const parsedDraft = draftText.trim() ? tryParseRange(draftText) : null;
  const atStart = ws.idx === 0;
  const saveStart = () => {
    if (!draft) return;
    const note = rangeToNotation(draft);
    app.updateSession((x) => { x.startingRanges = { ...x.startingRanges, [ws.pos]: note }; return x; });
    setDraft(null);
    app.notify(`${ws.pos} starting range set`);
  };
  const saveHere = () => {
    if (!draft) return;
    ws.insertEvent({ id: evId(), kind: 'setRange', position: ws.pos, notation: rangeToNotation(draft), reason: 'Range set by hand in the matrix editor' });
    setDraft(null);
  };
  return (
    <div className="col">
      {chartAt && <PreflopChartEditor initial={chartAt} onClose={() => setChartAt(null)} />}
      <div className="row">
        <div className="tabs" style={{ margin: 0, border: 'none' }}>
          {tracked.map((p) => {
            const hero = ws.session.seats.find((s) => s.position === p)?.isHero;
            return <button key={p} className={`${p === ws.pos ? 'active' : ''} ${p === ws.toAct ? 'to-act' : ''}`} onClick={() => app.set({ viewPos: p, selCombo: null })} title={p === ws.toAct ? `${p} is next to act` : undefined}>{p === ws.toAct && <span className="act-dot" aria-label="to act">▶ </span>}{p}{hero ? (ws.session.mode === 'actual' ? ' (hero, perceived)' : ' (hero range)') : ''}{ws.snap.folded[p] ? ' ✕' : ''}</button>;
          })}
        </div>
        <label className="small" title="After each action the matrix switches to the player who is next to act"><input type="checkbox" checked={app.settings.followAction ?? true} onChange={(e) => app.setSettings({ followAction: e.target.checked })} /> Follow action</label>
        <span className="spacer" />
        <select value={app.colorMode} onChange={(e) => app.set({ colorMode: e.target.value as ColorMode, highlight: null })} aria-label="Color mode">
          {MODES.map(([m, l], i) => <option key={m} value={m}>{i + 1}. {l}</option>)}
        </select>
      </div>
      <div className="row">
        {!editing && <button className="primary small" onClick={startEdit}>Edit {ws.pos} range</button>}
        {!editing && <button className="small" onClick={() => openChart(null)} title="Mark which hands each seat raises, calls, 3-bets, squeezes… preflop">Preflop charts…{(ws.session.preflopCharts?.length ?? 0) > 0 ? ` (${ws.session.preflopCharts!.length})` : ''}</button>}
        {!editing && ws.session.startingRanges[ws.pos] && <span className="small muted">starting range set · <button className="small" onClick={() => app.updateSession((x) => { const r = { ...x.startingRanges }; delete r[ws.pos]; x.startingRanges = r; return x; })}>reset to all hands</button></span>}
        {!editing && <span className="small muted">Pick a seat tab above, then edit its range: paint/erase cells, type notation or load from the library.</span>}
      </div>
      {editing && (
        <div className="panel col" style={{ background: 'var(--panel2)' }}>
          <div className="row">
            <b>Editing {ws.pos} range</b>
            <label>Brush</label><input type="range" min={0} max={1} step={0.05} value={brush} onChange={(e) => setBrush(Number(e.target.value))} aria-label="Brush weight" /><span className="mono">{pct(brush, 0)}</span>
            <Tip text="Click or drag over cells to paint them at the brush weight. Clicking a cell already at the brush weight erases it (drag to erase several)." />
            <button className="small" onClick={() => setD(new Float64Array(1326).fill(1))}>All hands</button>
            <button className="small" onClick={() => setD(new Float64Array(1326))}>Clear</button>
            <select value="" onChange={(e) => { const pr = app.presets.find((x) => x.id === e.target.value); if (pr) { const r = tryParseRange(pr.notation); if (r.ok) setD(r.weights); } }} style={{ maxWidth: 160 }} aria-label="Load from library">
              <option value="">Load from library…</option>
              {app.presets.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
            </select>
          </div>
          <ProfileQuickSelect pos={ws.pos} tableSize={ws.session.config.tableSize} seatProfileId={ws.session.seats.find((x) => x.position === ws.pos)?.profileId} draft={draft!} brush={brush || 1} onApply={setD} />
          <div className="row">
            <input className="grow mono" value={draftText} onChange={(e) => { setDraftText(e.target.value); const r = tryParseRange(e.target.value); if (r.ok) setDraft(r.weights); }} placeholder="e.g. 22+,A2s+,KTs+,AJo+" aria-label="Range notation" />
          </div>
          {parsedDraft && !parsedDraft.ok && <span className="err small">{parsedDraft.error}</span>}
          <div className="row">
            <span className="small">{rangeStats(draft!, null).weightedCombos.toFixed(1)} combos ({pct(rangeStats(draft!, null).percentOfAllHands)} of hands)</span>
            <span className="spacer" />
            <button className={atStart ? 'primary' : ''} onClick={saveStart} title="The range this seat starts the hand with; preflop actions then narrow it">Set as starting range</button>
            {!atStart && <button className="primary" onClick={saveHere} title="Recorded in the hand history at the current step">Set at this step</button>}
            <button onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </div>
      )}
      {hl && (
        <div className="row">
          <span className="small muted">Highlighted:</span>
          {hl.map((k) => <span key={k} className="hl-chip" title="weighted combos (raw combos), each combo counted once"><i style={{ background: keyColor(k, hl) }} />{hlName(k)} <b className="mono">{(hlData?.counts[k]?.w ?? 0).toFixed(1)}</b><span className="muted mono">({hlData?.counts[k]?.r ?? 0})</span></span>)}
          {hl.length > 1 && <span className="hl-chip"><b>Total {Object.values(hlData?.counts ?? {}).reduce((t, c) => t + c.w, 0).toFixed(1)}</b><span className="muted mono">({Object.values(hlData?.counts ?? {}).reduce((t, c) => t + c.r, 0)})</span></span>}
          <button className="small" onClick={() => app.set({ highlight: null })}>Clear highlight</button>
        </div>
      )}
      {isHero && ws.session.mode === 'actual' && <div className="notice info small">This is how the hero's range looks from the opponent's perspective (tracked from hero's actions). It is used as the counter-range for bucketing opponent hands. Hero's real cards are never removed from it.</div>}
      <div className="row">
        <span className="stat"><b>{st.rawCombos}</b><span>raw combos</span></span>
        <span className="stat"><b>{st.weightedCombos.toFixed(1)}</b><span>weighted</span></span>
        <span className="stat" title="Weighted combos ÷ 1,326"><b>{pct(st.percentOfAllHands)}</b><span>of all hands</span></span>
        <span className="stat"><b>{st.possibleCombos}</b><span>possible</span></span>
        <span className="stat" title="Current weighted combos ÷ weighted combos at hand start (both after card removal)"><b>{pct(retained)}</b><span>retained</span></span>
      </div>
      {app.colorMode === 'equity' && eqPlan && 'error' in eqPlan && <div className="notice small">{eqPlan.error}</div>}
      {app.colorMode === 'equity' && eqProg !== null && <div className="notice info small">Computing equity: {eqPlan && 'label' in eqPlan ? eqPlan.label : ''} … {Math.round(eqProg * 100)}%<div className="progress"><div style={{ width: `${eqProg * 100}%` }} /></div></div>}
      {app.colorMode === 'equity' && eqErr && <div className="notice error small">{eqErr}</div>}
      {app.colorMode === 'equity' && ws.equity && eqValid && eqProg === null && <div className="small muted">Equity of each combo: {ws.equity.label}. Cell number = average equity of the combos in range. Colour: red 0% → amber 50% → green 100%.</div>}
      {app.colorMode === 'action' && !ws.actionFactor && <div className="notice small">{ws.pos} has not acted yet at this step, so there is no action frequency to show. Add an action (or step forward in the timeline).</div>}
      {app.colorMode === 'action' && ws.actionFactor && <div className="small muted">Colour = how likely each combo is to take {ws.pos}'s last action under the model (red 0% → green 100%); bar height = weight.</div>}
      {app.colorMode === 'blockers' && <div className="small muted">Grey hatching: combos blocked by the board or dead cards. {hasHeroCards ? (isHero ? "This is the hero's own range, so the hero's cards don't block it." : <>Red hatching: combos <b>blocked by the hero's cards</b> ({ws.session.heroCards.length} cards).</>) : 'Enter hero cards in Setup to also see which combos your hand blocks (red).'} Cell count = combos still available / total.</div>}
      {app.colorMode === 'bucket' && !ws.assignments && <div className="notice small">Buckets need a board (flop or later).</div>}
      {editing ? (
        <RangeMatrix weights={draft!} mask={null} mode="weight" selected={[]} onSelect={() => {}} onPaint={paintDraft} label={`${ws.pos} range editor`} />
      ) : (
      <RangeMatrix
        comboColor={comboColor}
        hlMarks={!!hlData}
        weights={ws.weights} mask={ws.mask} mode={app.colorMode} assignments={ws.assignments} actionFactor={ws.actionFactor}
        equity={eqValid ? ws.equity?.values : null} baseMask={ws.baseMask} filterMatch={ws.filterMatch} hideFiltered={app.hideFiltered}
        selected={app.selClasses} onSelect={onSelect} multi={multi} label={`${ws.pos} range`}
        onInspectCombo={(c) => app.set({ selCombo: c })}
        board={ws.snap.board}
        preflopWeights={(() => { for (let k = ws.idx; k >= 0; k--) if (ws.snaps[k].board.length === 0) return ws.snaps[k].ranges[ws.pos] ?? null; return null; })()}
        history={ws.snaps.map((sn, k) => ({ sn, k })).filter(({ sn, k }) => k === 0 || k === ws.idx || k === ws.snaps.length - 1 || sn.changes.some((c) => c.position === ws.pos)).map(({ sn, k }) => ({ idx: k, label: k === 0 ? 'Start of hand' : sn.label, street: sn.street, weights: sn.ranges[ws.pos] }))}
        historyIdx={ws.idx}
        onJump={(k) => app.set({ cursor: k >= ws.snaps.length - 1 ? null : k })}
        onChart={(c) => openChart(c)}
      />
      )}
      {subData ? (
        <div className="legend sub-legend" data-testid="sub-legend">
          <span className="muted">Sub-buckets (weighted combos) — click one to show only it; pick a bucket in the Buckets tab to see bucket colours:</span>
          {subData.counts.map(([k, c]) => (
            <button key={k} className="hl-chip" onClick={() => app.set({ highlight: { pos: ws.pos, keys: [k] } })} title={hlName(k)}>
              <i style={{ background: hlColor(k) }} />{DRILL_PARENTS[c.parent]} · {hlName(k).split(' · ').slice(1).join(' · ') || hlName(k)} <b className="mono">{c.w.toFixed(1)}</b>
            </button>
          ))}
        </div>
      ) : <MatrixLegend mode={app.colorMode} />}
      {!editing && <StrengthPanel />}
      <div className="row">
        <label><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> Multi-select (touch)</label>
        <select value={app.settings.cellLabel ?? 'combos'} onChange={(e) => app.setSettings({ cellLabel: e.target.value as 'combos' | 'weight' | 'both' })} aria-label="Cell number" title="Number shown in each cell">
          <option value="combos">Cells: combos available/total</option>
          <option value="weight">Cells: avg weight %</option>
          <option value="both">Cells: both</option>
        </select>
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
