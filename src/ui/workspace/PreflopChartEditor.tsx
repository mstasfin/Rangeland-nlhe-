import { useEffect, useMemo, useRef, useState } from 'react';
import { OpponentTuner } from './OpponentTuner';
import { builtinProfiles, type PlayerProfile } from '../../engine/profiles';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { Modal, Tip } from '../common';
import { CLASS_COMBOS, CLASS_NAMES, COMBO_CLASS, COMBO_HI, COMBO_LO, NUM_COMBOS, classKind, comboToPretty } from '../../engine/combos';
import { uiAlert, uiConfirm, uiPrompt } from '../dialogs';
import { preflopAdvice } from '../../engine/preflopAdvice';
import { suitOf, SUIT_SYMBOLS } from '../../engine/cards';
import { POSITIONS, rakeImpact } from '../../engine/game';
import { rangeToNotation, tryParseRange } from '../../engine/parser';
import {
  ChartAction, ChartNode, PreflopChart, NODE_LABEL, nodeActions, nodesFor, vsOptions, actionArray, toSparse,
  HAND_GROUPS, GROUP_OF_CLASS, GROUP_COMBOS, QUICK_GROUPS,
} from '../../engine/preflopCharts';
import { uid } from '../../engine/factory';

type Brush = ChartAction | 'fold';
export const ACTION_COLOR: Record<Brush, string> = { raise: 'var(--pf-raise)', call: 'var(--pf-call)', limp: 'var(--pf-limp)', check: 'var(--pf-check)', fold: 'var(--pf-fold)' };
type Arrs = Partial<Record<ChartAction, Float64Array>>;
const SUIT_ORDER = [3, 2, 1, 0]; // ♠ ♥ ♦ ♣
const NODE_SHORT: Record<ChartNode, string> = { unopened: 'Unopened', vsLimp: 'vs limp', vsOpen: 'vs open', vsOpenCall: 'vs open + call', vs3bet: 'vs 3-bet', vs4bet: 'vs 4-bet', limpVsRaise: 'Limped, raised' };
const SHORT: Record<string, string> = {
  'Open raise (RFI)': 'RFI', 'Open limp': 'Limp', 'Complete (limp)': 'Complete', 'Complete (overlimp)': 'Complete', 'Overlimp': 'Overlimp',
  'Iso-raise': 'Iso', 'Check option': 'Check', 'Cold call': 'Call', 'Defend (call)': 'Defend', 'Overcall (cold call)': 'Overcall',
  'Overcall (defend)': 'Overcall', 'Squeeze': 'Squeeze', 'Call 3-bet': 'Call', '4-bet': '4-bet', 'Call 4-bet': 'Call', '5-bet / jam': '5-bet',
  'Limp-call': 'Call', 'Limp-reraise': 'Raise', '3-bet': '3-bet',
};

/** Pop-up editor for the user's preflop charts: per seat and situation, the action of every combo. */
export function PreflopChartEditor({ onClose, initial }: { onClose: () => void; initial?: { pos?: string; node?: ChartNode; vs?: string; cls?: number } }) {
  const app = useApp();
  const ws = useWS();
  const s = ws.session;
  const positions = POSITIONS[s.config.tableSize];
  const [pos, setPos] = useState(initial?.pos && positions.includes(initial.pos) ? initial.pos : positions[0]);
  const nodes = nodesFor(pos, positions);
  const [nodeSel, setNode] = useState<ChartNode>(initial?.node ?? 'unopened');
  const node = nodes.includes(nodeSel) ? nodeSel : nodes[0];
  const vsList = vsOptions(node, pos, positions);
  const [vsSel, setVs] = useState(initial?.vs ?? 'any');
  const vs = vsList.includes(vsSel) ? vsSel : 'any';
  const acts = nodeActions(node, pos);
  const live = acts.filter((a) => a.action !== 'fold').map((a) => a.action as ChartAction);
  const hasFold = acts.some((a) => a.action === 'fold');
  const [brushSel, setBrush] = useState<Brush>('raise');
  const brush: Brush = acts.some((a) => a.action === brushSel) ? brushSel : live[live.length - 1];
  const [freq, setFreq] = useState(1);
  const [suits, setSuits] = useState<boolean[]>([true, true, true, true]);
  const [focus, setFocus] = useState<number | null>(initial?.cls ?? null);
  const [text, setText] = useState('');
  const [qMode, setQMode] = useState<'add' | 'remove' | 'keep'>('add');
  // the seat's starting range: only these hands can be charted, and they keep their exact starting weights
  const startNote = s.startingRanges[pos] ?? null;
  const start = useMemo(() => {
    if (startNote) { const r = tryParseRange(startNote); if (r.ok) return r.weights; }
    return new Float64Array(NUM_COMBOS).fill(1);
  }, [startNote]);
  const startStats = useMemo(() => { let w = 0, r = 0; for (const x of start) if (x > 0) { w += x; r++; } return { w, r }; }, [start]);
  const inStart = (id: number) => start[id] > 0;
  const notIn = (what: string) => void uiAlert(`${what} is not in ${pos}'s starting range, so it can't be marked in ${pos}'s charts. To use it, first add it to the starting range (Edit ${pos} range → Set as starting range).`, 'Not in the starting range');
  const charts = s.preflopCharts ?? [];
  const chart = charts.find((c) => c.position === pos && c.node === node && c.vs === vs) ?? null;
  const saved: Arrs = useMemo(() => Object.fromEntries(live.map((a) => [a, actionArray(chart, a)])), [chart, live.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState<Arrs | null>(null);
  const arrs = draft ?? saved;
  const stroke = useRef<{ erase: boolean; arrs: Arrs } | null>(null);

  const save = (a: Arrs) => {
    const freqs: PreflopChart['freqs'] = {};
    let any = false;
    for (const k of live) { const sp = toSparse(a[k]!); freqs[k] = sp; if (sp.length) any = true; }
    app.updateSession((x) => {
      const list = (x.preflopCharts ?? []).filter((c) => !(c.position === pos && c.node === node && c.vs === vs));
      if (any) list.push({ id: chart?.id ?? uid(), position: pos, node, vs, freqs, updatedAt: Date.now() });
      x.preflopCharts = list;
      return x;
    });
  };
  const suitOk = (id: number) => suits[suitOf(COMBO_HI[id])] && suits[suitOf(COMBO_LO[id])];
  /** set `brush` to frequency f on these combos; the other actions shrink to fit (fold = remainder) */
  const apply = (a: Arrs, ids: number[], b: Brush, f: number) => {
    for (const id of ids) {
      const others = live.filter((k) => k !== b);
      if (b !== 'fold') a[b]![id] = f;
      const room = b === 'fold' ? 1 - f : 1 - f;
      const tot = others.reduce((t, k) => t + a[k]![id], 0);
      if (tot > room + 1e-9) for (const k of others) a[k]![id] = tot > 0 ? (a[k]![id] * room) / tot : 0;
    }
  };
  const copy = (a: Arrs): Arrs => Object.fromEntries(live.map((k) => [k, new Float64Array(a[k]!)]));
  const idsOf = (cls: number) => CLASS_COMBOS[cls].filter(suitOk);
  const isSet = (a: Arrs, ids: number[], b: Brush, f: number) => ids.length > 0 && ids.every((id) => (b === 'fold' ? live.every((k) => a[k]![id] < 1e-9) : Math.abs(a[b]![id] - f) < 1e-9));
  const paint = (cls: number, first: boolean) => {
    const all = idsOf(cls);
    const ids = all.filter(inStart);
    if (!ids.length) { if (first && all.length) notIn(CLASS_NAMES[cls]); return; }
    if (first) stroke.current = { erase: brush !== 'fold' && isSet(arrs, ids, brush, freq), arrs: copy(arrs) };
    const st = stroke.current;
    if (!st) return;
    apply(st.arrs, ids, st.erase ? brush : brush, st.erase ? 0 : freq);
    setDraft(copy(st.arrs));
  };
  const endStroke = () => { if (stroke.current) { save(stroke.current.arrs); stroke.current = null; setDraft(null); } };
  const clickCombo = (id: number) => {
    if (!inStart(id)) { notIn(comboToPretty(id)); return; }
    const a = copy(arrs);
    apply(a, [id], brush, brush !== 'fold' && Math.abs(a[brush]![id] - freq) < 1e-9 ? 0 : freq);
    save(a);
  };
  const setFromText = () => {
    const r = tryParseRange(text);
    if (!r.ok) return;
    const a = copy(arrs);
    let skipped = 0;
    for (let i = 0; i < NUM_COMBOS; i++) if (r.weights[i] > 0 && suitOk(i)) { if (!inStart(i)) { skipped++; continue; } apply(a, [i], brush, freq * r.weights[i]); }
    save(a);
    if (skipped) app.notify(`${skipped} combo(s) skipped: not in ${pos}'s starting range`);
  };
  /** quick select: add / remove / keep only a group of hands for the selected action */
  const quick = (test: (id: number) => boolean, mode: 'add' | 'remove' | 'keep') => {
    const a = copy(arrs);
    let skipped = 0;
    for (let id = 0; id < NUM_COMBOS; id++) {
      if (!suitOk(id)) continue;
      const hit = test(id);
      if (mode === 'add' && hit) { if (!inStart(id)) { skipped++; continue; } apply(a, [id], brush, freq); }
      else if (brush !== 'fold' && ((mode === 'remove' && hit) || (mode === 'keep' && !hit))) a[brush]![id] = 0;
    }
    save(a);
    if (skipped) app.notify(`${skipped} combo(s) skipped: not in ${pos}'s starting range`);
  };
  const customs = app.settings.quickSelects ?? [];
  const addCustom = async () => {
    const notation = await uiPrompt('Hands for the new quick-select button (range notation, e.g. "TT+,AQs+,KQs" or "AhKh,AsKs"):', text || '', 'New quick select');
    if (!notation) return;
    const r = tryParseRange(notation);
    if (!r.ok) { await uiAlert(r.error, 'Invalid hands'); return; }
    const nm = await uiPrompt('Name for the button:', notation.length > 18 ? 'My hands' : notation, 'New quick select');
    if (!nm) return;
    app.setSettings({ quickSelects: [...customs.filter((c) => c.name !== nm), { name: nm, notation }] });
  };
  const clearAction = () => { const a = copy(arrs); if (brush === 'fold') { for (const k of live) a[k]!.fill(0); } else a[brush]!.fill(0); save(a); };

  // per-action totals and the hand-class breakdown
  const table = useMemo(() => {
    const rows = HAND_GROUPS.map(() => ({ by: {} as Record<string, number> }));
    const tot: Record<string, number> = {};
    for (let cls = 0; cls < 169; cls++) {
      const g = GROUP_OF_CLASS[cls];
      for (const id of CLASS_COMBOS[cls]) {
        const w0 = start[id];
        if (!(w0 > 0)) continue;
        let used = 0;
        rows[g].by.start = (rows[g].by.start ?? 0) + w0; tot.start = (tot.start ?? 0) + w0;
        for (const k of live) { const f = arrs[k]![id]; used += f; rows[g].by[k] = (rows[g].by[k] ?? 0) + f * w0; tot[k] = (tot[k] ?? 0) + f * w0; }
        const rest = Math.max(0, 1 - used) * w0;
        rows[g].by.fold = (rows[g].by.fold ?? 0) + rest; tot.fold = (tot.fold ?? 0) + rest;
      }
    }
    return { rows, tot };
  }, [arrs, start, live.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const restLabel = hasFold ? 'Fold' : 'Not marked';
  const cols: { k: string; label: string; color: string }[] = [...live.map((k) => ({ k, label: acts.find((a) => a.action === k)!.label, color: ACTION_COLOR[k] })), { k: 'fold', label: restLabel, color: ACTION_COLOR.fold }];

  /** bars = action frequency × starting weight, averaged over the class's combos (the exact share of the class) */
  const cellBars = (cls: number) => {
    const ids = CLASS_COMBOS[cls];
    const parts = live.map((k) => ({ k, v: ids.reduce((t, id) => t + arrs[k]![id] * start[id], 0) / ids.length }));
    return parts.filter((p) => p.v > 1e-9);
  };
  const startOf = (cls: number) => CLASS_COMBOS[cls].reduce((t, id) => t + start[id], 0) / CLASS_COMBOS[cls].length;
  const pct = (v: number) => `${Math.round(v * 100)}%`;

  // recommendation box
  const vsSeat = vs !== 'any' ? s.seats.find((x) => x.position === vs) : undefined;
  // opponent for the recommendations: the raiser's own profile, or any profile picked here, tuned with what-if sliders
  const seatProfId = vsSeat?.profileId;
  const [oppSel, setOppSel] = useState('');
  const baseId = (oppSel && app.profiles.some((p) => p.id === oppSel) ? oppSel : '') || (seatProfId && app.profiles.some((p) => p.id === seatProfId) ? seatProfId : '') || 'tmpl-unknown';
  const baseOpp = app.profiles.find((p) => p.id === baseId) ?? app.profiles[0] ?? null;
  const [oppEdit, setOppEdit] = useState<PlayerProfile | null>(null);
  useEffect(() => setOppEdit(null), [baseId]);
  const opp = oppEdit ?? baseOpp;
  const cycleOpp = (d: number) => {
    const ids = app.profiles.map((p) => p.id);
    const i = ids.indexOf(baseId);
    setOppSel(ids[(i + d + ids.length) % ids.length]);
  };
  const saveOpp = async () => {
    if (!opp) return;
    const name = await uiPrompt('Name for the new profile:', `${baseOpp?.name ?? 'Profile'} (adjusted)`, 'Save opponent profile');
    if (!name) return;
    const np: PlayerProfile = { ...opp, id: `user-${uid()}`, name, source: 'user', archetype: opp.archetype };
    app.saveProfile(np);
    setOppSel(np.id);
    app.notify(`Saved profile "${name}"`);
  };
  const deleteOpp = async () => {
    if (!baseOpp || baseOpp.id.startsWith('tmpl-')) return;
    const seatsHere = s.seats.filter((x) => x.profileId === baseOpp.id).map((x) => x.position);
    const ok = await uiConfirm(`Delete the profile "${baseOpp.name}"? This cannot be undone.${seatsHere.length ? `\n\n${seatsHere.join(', ')} use${seatsHere.length === 1 ? 's' : ''} it in this hand and will switch to Unknown.` : ''}\nOther saved hands that use it fall back to Unknown.`, { title: 'Delete profile', ok: 'Delete', danger: true });
    if (!ok) return;
    if (seatsHere.length) app.updateSession((x) => { x.seats = x.seats.map((st) => (st.profileId === baseOpp.id ? { ...st, profileId: 'tmpl-unknown' } : st)); return x; });
    app.deleteProfile(baseOpp.id);
    setOppSel('');
    setOppEdit(null);
    app.notify(`Deleted profile "${baseOpp.name}"`);
  };
  const resetTemplate = async () => {
    if (!baseOpp || !baseOpp.id.startsWith('tmpl-')) return;
    if (!(await uiConfirm(`Reset the built-in "${baseOpp.name}" profile to its original numbers?`, { title: 'Reset built-in profile', ok: 'Reset' }))) return;
    app.deleteProfile(baseOpp.id);
    setOppEdit(null);
  };
  const tmplChanged = !!baseOpp && baseOpp.id.startsWith('tmpl-') && JSON.stringify(baseOpp) !== JSON.stringify(builtinProfiles().find((p) => p.id === baseOpp.id));
  const assignOpp = () => {
    if (!vsSeat || !baseOpp) return;
    app.updateSession((x) => { x.seats = x.seats.map((st) => (st.position === vs ? { ...st, profileId: baseOpp.id } : st)); return x; });
    setOppSel('');
    app.notify(`${vs} now uses the "${baseOpp.name}" profile in this hand`);
  };
  const mySeat = s.seats.find((x) => x.position === pos);
  const effBB = mySeat ? Math.min(mySeat.stack, vsSeat?.stack ?? mySeat.stack) / s.config.bigBlind : 100;
  const rake = rakeImpact(s.config);
  const advice = useMemo(() => preflopAdvice({ node, position: pos, positions, tableSize: s.config.tableSize, vs, start, opp, effBB, rakeFrac: rake.frac, rakeText: rake.text }),
    [node, pos, vs, start, opp, effBB, s.config.tableSize, rake.frac, rake.text]); // eslint-disable-line react-hooks/exhaustive-deps
  const picture = useMemo(() => nodes.map((n) => {
    const v = vsOptions(n, pos, positions).includes(vs) ? vs : 'any';
    const inp = { node: n, position: pos, positions, tableSize: s.config.tableSize, vs: v, start, effBB, rakeFrac: rake.frac, rakeText: rake.text };
    return { n, v, adv: preflopAdvice({ ...inp, opp }), avg: preflopAdvice({ ...inp, opp: null }) };
  }), [nodes.join(), pos, vs, start, effBB, s.config.tableSize, opp, rake.frac]); // eslint-disable-line react-hooks/exhaustive-deps
  const delta = (a: number, b: number | undefined) => {
    const d = Math.round(a - (b ?? 0));
    return d === 0 ? null : <span className={`pfc-delta ${d > 0 ? 'up' : 'down'}`} title="Change against an average (Unknown) opponent">{d > 0 ? `+${d}` : `−${-d}`}</span>;
  };
  const useAdvice = async () => {
    if (live.some((k) => arrs[k]!.some((x) => x > 0)) && !(await uiConfirm(`Replace the current ${pos} chart (${NODE_LABEL[node]}, vs ${vs}) with the suggested one? You can undo this.`, { title: 'Use suggestion', ok: 'Replace' }))) return;
    const a = copy(arrs);
    for (const k of live) a[k] = new Float64Array(advice.suggestion[k] ?? new Float64Array(NUM_COMBOS));
    save(a);
  };
  const overview = positions.map((p) => ({ p, nodes: nodesFor(p, positions) }));
  const chartCount = (p: string, n: ChartNode) => charts.filter((c) => c.position === p && c.node === n).length;

  return (
    <Modal title="Preflop charts — mark each combo's action" onClose={() => { endStroke(); onClose(); }}>
      <div className="pfc" data-testid="preflop-charts" onPointerUp={endStroke} onPointerLeave={endStroke}>
        <div className="row">
          <label>Seat <select aria-label="Chart seat" value={pos} onChange={(e) => { setPos(e.target.value); setFocus(null); }}>{positions.map((p) => <option key={p} value={p}>{p}{ws.session.seats.find((x) => x.position === p)?.isHero ? ' (hero)' : ''}</option>)}</select></label>
          <label>Situation <select aria-label="Chart situation" value={node} onChange={(e) => setNode(e.target.value as ChartNode)}>{nodes.map((n) => <option key={n} value={n}>{NODE_LABEL[n]}</option>)}</select></label>
          <label>vs <select aria-label="Chart opener" value={vs} onChange={(e) => setVs(e.target.value)} title="The raiser this chart is for. 'any' is used when there is no chart for the actual raiser.">{vsList.map((v) => <option key={v} value={v}>{v === 'any' ? 'any raiser' : v}</option>)}</select></label>
          <label className="small"><input type="checkbox" checked={s.useCharts !== false} onChange={(e) => app.updateSession((x) => { x.useCharts = e.target.checked; return x; })} /> Use my charts in this hand</label>
          <Tip text="When the hand is replayed, a preflop action by this seat in this situation multiplies its range by the chart's frequency for that action (in place of the profile model). A chart for the actual raiser wins over the 'any raiser' chart. An action override typed in the Action model tab still wins over both." />
        </div>
        <div className="pfc-start" data-testid="chart-start">
          <b>{pos}'s starting range:</b> <span className="mono">{pct(startStats.w / NUM_COMBOS)}</span> of hands · <span className="mono">{startStats.r}</span> combos{Math.abs(startStats.w - startStats.r) > 1e-6 && <> (<span className="mono">{startStats.w.toFixed(1)}</span> after partial weights)</>}
          {startNote ? <> · <span className="mono pfc-start-note" title={startNote}>{startNote}</span></> : <span className="muted"> · no starting range set, so every hand is allowed</span>}
          <span className="muted"> · hatched cells are outside it and can't be marked; bars show action × starting weight.</span>
        </div>
        <div className="row pfc-actions">
          <span className="small muted">Actions here:</span>
          {acts.map((a) => (
            <button key={a.action} className={`small ${brush === a.action ? 'primary' : ''}`} aria-pressed={brush === a.action} onClick={() => setBrush(a.action)}>
              <i className="sw" style={{ background: ACTION_COLOR[a.action] }} />{a.label}
            </button>
          ))}
          <label className="small">at <input type="range" min={0.05} max={1} step={0.05} value={freq} onChange={(e) => setFreq(Number(e.target.value))} aria-label="Brush frequency" /> <b className="mono">{Math.round(freq * 100)}%</b></label>
          <span className="small muted">Suits:</span>
          {SUIT_ORDER.map((su) => (
            <label key={su} className={`small suit-f s${su}`}><input type="checkbox" checked={suits[su]} onChange={(e) => setSuits(suits.map((x, i) => (i === su ? e.target.checked : x)))} aria-label={`Paint ${SUIT_SYMBOLS[su]} combos`} />{SUIT_SYMBOLS[su]}</label>
          ))}
        </div>
        <div className="pfc-body">
          <div className="col">
            <div className="matrix pfc-grid" aria-label="Preflop chart matrix">
              {CLASS_NAMES.map((name, cls) => (
                <div key={cls} data-cls={cls} className={`cell ${classKind(cls) === 'pair' ? 'pair' : ''} ${focus === cls ? 'sel' : ''} ${startOf(cls) > 0 ? '' : 'out'}`} title={`${name} (start ${pct(startOf(cls))}): ${cellBars(cls).map((p) => `${acts.find((a) => a.action === p.k)?.label} ${Math.round(p.v * 100)}%`).join(', ') || restLabel}`}
                  onPointerDown={(e) => { (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); setFocus(cls); paint(cls, true); }}
                  onPointerEnter={(e) => { if (e.buttons & 1 && stroke.current) paint(cls, false); }}>
                  {startOf(cls) > 0 && startOf(cls) < 1 && <div className="pfc-startw" style={{ height: `${startOf(cls) * 100}%` }} />}
                  <div className="pfc-bars">{cellBars(cls).map((p) => <i key={p.k} style={{ width: `${p.v * 100}%`, background: ACTION_COLOR[p.k] }} />)}</div>
                  <span className="lbl">{name}</span>
                </div>
              ))}
            </div>
            <div className="small muted">Click or drag over cells to mark them with the selected action (click a fully marked cell again to unmark). Only combos of the ticked suits are painted.</div>
            {focus !== null && (
              <div className="pfc-combos" data-testid="chart-combos">
                <div className="small"><b>{CLASS_NAMES[focus]}</b> combos — click one to mark or unmark it with <b>{acts.find((a) => a.action === brush)?.label}</b> at {Math.round(freq * 100)}%:</div>
                <div className="row">
                  {CLASS_COMBOS[focus].map((id) => {
                    const parts = live.map((k) => ({ k, v: arrs[k]![id] })).filter((p) => p.v > 1e-9);
                    return (
                      <button key={id} className={`small pfc-combo ${inStart(id) ? '' : 'out'}`} onClick={() => clickCombo(id)} title={`start weight ${pct(start[id])}` + (inStart(id) ? '' : ' (not in the starting range)') + ' — ' + parts.map((p) => `${acts.find((a) => a.action === p.k)?.label} ${Math.round(p.v * 100)}%`).join(', ') || restLabel}>
                        <span className="mono">{comboToPretty(id)}</span> <span className="muted pfc-w">{pct(start[id])}</span>
                        <span className="pfc-mini">{parts.map((p) => <i key={p.k} style={{ width: `${p.v * 100}%`, background: ACTION_COLOR[p.k] }} />)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="pfc-quick" data-testid="quick-select">
              <div className="row">
                <b className="small">Quick select</b>
                <span className="small muted">for <b>{acts.find((a) => a.action === brush)?.label}</b>{qMode === 'add' ? ` at ${pct(freq)}` : ''}:</span>
                {(['add', 'remove', 'keep'] as const).map((m) => (
                  <button key={m} className={`small ${qMode === m ? 'primary' : ''}`} aria-pressed={qMode === m} disabled={m !== 'add' && brush === 'fold'} onClick={() => setQMode(m)}>{m === 'add' ? 'Add' : m === 'remove' ? 'Remove' : 'Keep only'}</button>
                ))}
              </div>
              <div className="row">
                {QUICK_GROUPS.map((g) => (
                  <button key={g.name} className="small chip" onClick={() => quick((id) => g.test(COMBO_CLASS[id]), brush === 'fold' ? 'add' : qMode)}>{g.name}</button>
                ))}
                {customs.map((c) => {
                  const r = tryParseRange(c.notation);
                  return (
                    <span key={c.name} className="chip custom">
                      <button className="small" title={c.notation} disabled={!r.ok} onClick={() => r.ok && quick((id) => r.weights[id] > 0, brush === 'fold' ? 'add' : qMode)}>{c.name}</button>
                      <button className="small x" aria-label={`Delete quick select ${c.name}`} onClick={() => app.setSettings({ quickSelects: customs.filter((x) => x.name !== c.name) })}>×</button>
                    </span>
                  );
                })}
                <button className="small" onClick={addCustom}>+ Custom…</button>
              </div>
              <div className="small muted">Add marks the group's hands (only those in {pos}'s starting range, ticked suits only). Remove unmarks them for this action; Keep only unmarks everything else.</div>
            </div>
            <div className="row">
              <input aria-label="Chart notation" placeholder="e.g. 99+,AQs+,A5s,AKo" value={text} onChange={(e) => setText(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
              <button className="small" disabled={!text.trim() || !tryParseRange(text).ok} onClick={setFromText}>Mark as {acts.find((a) => a.action === brush)?.label}</button>
              <select className="small" value="" aria-label="Mark from library" onChange={(e) => { const pr = app.presets.find((x) => x.id === e.target.value); if (pr) setText(pr.notation); }}>
                <option value="">From library…</option>
                {app.presets.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
              </select>
              <button className="small" onClick={clearAction}>Clear {brush === 'fold' ? 'all actions' : acts.find((a) => a.action === brush)?.label}</button>
            </div>
          </div>
          <div className="col pfc-side">
            <table className="t small pfc-table">
              <thead><tr><th>Hand class</th><th style={{ textAlign: 'right' }} title="Combos in the starting range (weighted)">Start</th>{cols.map((c) => <th key={c.k} style={{ textAlign: 'right' }}><i className="sw" style={{ background: c.color }} />{c.label}</th>)}</tr></thead>
              <tbody>
                {HAND_GROUPS.map((g, i) => (
                  <tr key={g}><td>{g} <span className="muted">({GROUP_COMBOS[i]})</span></td><td className="mono" style={{ textAlign: 'right' }}>{(table.rows[i].by.start ?? 0).toFixed(1)}</td>{cols.map((c) => <td key={c.k} className="mono" style={{ textAlign: 'right' }}>{(table.rows[i].by[c.k] ?? 0).toFixed(1)}</td>)}</tr>
                ))}
                <tr className="tot"><td>Total combos</td><td className="mono" style={{ textAlign: 'right' }}>{(table.tot.start ?? 0).toFixed(1)}</td>{cols.map((c) => <td key={c.k} className="mono" style={{ textAlign: 'right' }}>{(table.tot[c.k] ?? 0).toFixed(1)}</td>)}</tr>
                <tr className="tot"><td>% of starting range</td><td className="mono" style={{ textAlign: 'right' }}>100%</td>{cols.map((c) => <td key={c.k} className="mono" style={{ textAlign: 'right' }}>{(((table.tot[c.k] ?? 0) / Math.max(1e-9, table.tot.start ?? 0)) * 100).toFixed(1)}%</td>)}</tr>
                <tr className="tot"><td>% of all hands</td><td className="mono" style={{ textAlign: 'right' }}>{(((table.tot.start ?? 0) / NUM_COMBOS) * 100).toFixed(1)}%</td>{cols.map((c) => <td key={c.k} className="mono" style={{ textAlign: 'right' }}>{(((table.tot[c.k] ?? 0) / NUM_COMBOS) * 100).toFixed(1)}%</td>)}</tr>
              </tbody>
            </table>
            <div className="small">
              {live.map((k) => <div key={k} className="pfc-note"><b>{acts.find((a) => a.action === k)?.label}:</b> <span className="mono">{rangeToNotation(arrs[k]!) || '—'}</span></div>)}
            </div>
            <details open>
              <summary className="small">Situations and actions for every seat ({s.config.tableSize}-handed)</summary>
              <table className="t small pfc-overview">
                <thead><tr><th>Seat</th>{Object.keys(NODE_LABEL).map((n) => <th key={n} title={NODE_LABEL[n as ChartNode]}>{NODE_SHORT[n as ChartNode]}</th>)}</tr></thead>
                <tbody>
                  {overview.map(({ p, nodes: ns }) => (
                    <tr key={p}><td><b>{p}</b></td>{(Object.keys(NODE_LABEL) as ChartNode[]).map((n) => (
                      <td key={n} className={ns.includes(n) ? 'clickable' : 'muted'} onClick={() => { if (ns.includes(n)) { setPos(p); setNode(n); } }}
                        title={ns.includes(n) ? nodeActions(n, p).map((a) => a.label).join(' · ') : 'Not possible for this seat'}>
                        {!ns.includes(n) ? '—' : chartCount(p, n) ? <b className={p === pos && n === node ? 'cur' : ''}>✓ {chartCount(p, n)}</b> : <span className={p === pos && n === node ? 'cur' : ''}>{nodeActions(n, p).filter((a) => a.action !== 'fold').map((a) => SHORT[a.label] ?? a.label).join(' / ')}</span>}
                      </td>
                    ))}</tr>
                  ))}
                </tbody>
              </table>
              <div className="small muted">✓ n = charts saved for that seat and situation (one per raiser). Click a cell to edit it. Hover for the actions.</div>
            </details>
          </div>
        </div>
        <div className="pfc-advice" data-testid="chart-advice">
          <div className="pfc-opp" data-testid="chart-opponent">
            <div className="row">
              <b>Opponent profile</b>
              <button className="small" onClick={() => cycleOpp(-1)} aria-label="Previous profile" title="Previous profile">◀</button>
              <select aria-label="Opponent profile" value={oppSel} onChange={(e) => setOppSel(e.target.value)}>
                <option value="">{vsSeat ? `${vs}'s profile in this hand (${app.profiles.find((p) => p.id === seatProfId)?.name ?? '?'})` : 'Unknown (average player)'}</option>
                {app.profiles.map((p) => <option key={p.id} value={p.id}>{p.name}{p.source === 'user' ? ' (yours)' : ''}</option>)}
              </select>
              <button className="small" onClick={() => cycleOpp(1)} aria-label="Next profile" title="Next profile">▶</button>
              {baseOpp && !baseOpp.id.startsWith('tmpl-') && <button className="small danger" onClick={deleteOpp} title="Delete this profile (yours) from the list">🗑 Delete profile</button>}
              {tmplChanged && <button className="small" onClick={resetTemplate} title="Built-in profiles can't be deleted; this restores the original numbers">Reset built-in</button>}
              {oppEdit && <span className="small pfc-edited">adjusted — not saved</span>}
              {oppEdit && <button className="small" onClick={() => setOppEdit(null)}>Reset to {baseOpp?.name}</button>}
              {oppEdit && <button className="small" onClick={saveOpp}>Save as new profile…</button>}
              {vsSeat && !oppEdit && baseOpp && baseOpp.id !== seatProfId && <button className="small" onClick={assignOpp}>Give {vs} this profile in the hand</button>}
              <Tip text={`The profile is used for ${vs !== 'any' ? vs : 'the opponent'} in every situation below (the opener, 3-bettor, limper or raiser — or the players left to act when the pot is unopened). Move any slider: the recommendation and the whole picture update at once. +n / −n = combos added or removed compared with an average (Unknown) opponent. Changes here do not touch the saved profile until you save them.`} />
            </div>
            <details className="pfc-opp-attrs" open>
              <summary className="small">All attributes of {opp?.name ?? 'the opponent'}{oppEdit ? ' (adjusted)' : ''} — drag to adjust</summary>
              {opp && <OpponentTuner profile={opp} original={oppEdit ? baseOpp : null} onChange={(p) => setOppEdit(p)} />}
            </details>
          </div>
          <div className="row">
            <b>Recommendation — {advice.title}</b>
            <button className="small primary" onClick={useAdvice}>Use as this chart</button>
            <span className="small muted" data-testid="advice-rake">{rake.frac > 0 ? `${rake.text} — calls ×${rake.callFactor.toFixed(2)}` : 'No rake entered (Setup: Rake % / cap / drop)'}</span>
          </div>
          <table className="t small">
            <thead><tr><th>Action</th><th>Role</th><th style={{ textAlign: 'right' }}>Combos</th><th>Hands (from {pos}'s starting range)</th></tr></thead>
            <tbody>
              {advice.lines.map((l, i) => (
                <tr key={i}><td><i className="sw" style={{ background: ACTION_COLOR[l.action] }} />{l.label}</td><td>{l.role}</td><td className="mono" style={{ textAlign: 'right' }}>{l.combos.toFixed(1)} {delta(l.combos, picture.find((x) => x.n === node)?.avg.lines.find((y) => y.role === l.role)?.combos)}</td><td className="mono pfc-adv-hands">{l.notation || '—'}</td></tr>
              ))}
            </tbody>
          </table>
          <ul className="small">{advice.comments.map((c, i) => <li key={i}>{c}</li>)}</ul>
          <details data-testid="chart-picture" open>
            <summary className="small"><b>Whole picture for {pos}</b> — the suggested plan in every situation against {opp?.name ?? 'an average player'}{oppEdit ? ' (adjusted)' : ''}, from the same starting range</summary>
            <table className="t small pfc-picture">
              <thead><tr><th>Situation</th><th>Suggested actions (hands)</th><th>Your chart</th></tr></thead>
              <tbody>
                {picture.map(({ n, v, adv: a, avg }) => (
                  <tr key={n} className={n === node ? 'cur' : ''}>
                    <td><button className="small link" onClick={() => setNode(n)}>{NODE_LABEL[n]}</button>{v !== 'any' && <span className="muted"> vs {v}</span>}</td>
                    <td>{a.lines.filter((l) => l.action !== 'fold').map((l, i) => (
                      <div key={i}><i className="sw" style={{ background: ACTION_COLOR[l.action] }} /><b>{l.role}</b> <span className="muted">({l.combos.toFixed(0)})</span>{delta(l.combos, avg.lines.find((y) => y.role === l.role)?.combos)}: <span className="mono">{l.notation}</span></div>
                    ))}{!a.lines.some((l) => l.action !== 'fold') && <span className="muted">fold everything</span>}</td>
                    <td>{chartCount(pos, n) ? <b>✓ {chartCount(pos, n)}</b> : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>
      </div>
    </Modal>
  );
}
