import { useMemo, useRef, useState } from 'react';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { Modal, Tip } from '../common';
import { CLASS_COMBOS, CLASS_NAMES, COMBO_HI, COMBO_LO, NUM_COMBOS, classKind, comboToPretty } from '../../engine/combos';
import { suitOf, SUIT_SYMBOLS } from '../../engine/cards';
import { POSITIONS } from '../../engine/game';
import { rangeToNotation, tryParseRange } from '../../engine/parser';
import {
  ChartAction, ChartNode, PreflopChart, NODE_LABEL, nodeActions, nodesFor, vsOptions, actionArray, toSparse,
  HAND_GROUPS, GROUP_OF_CLASS, GROUP_COMBOS,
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
  const paint = (cls: number, start: boolean) => {
    const ids = idsOf(cls);
    if (!ids.length) return;
    if (start) stroke.current = { erase: brush !== 'fold' && isSet(arrs, ids, brush, freq), arrs: copy(arrs) };
    const st = stroke.current;
    if (!st) return;
    apply(st.arrs, ids, st.erase ? brush : brush, st.erase ? 0 : freq);
    setDraft(copy(st.arrs));
  };
  const endStroke = () => { if (stroke.current) { save(stroke.current.arrs); stroke.current = null; setDraft(null); } };
  const clickCombo = (id: number) => {
    const a = copy(arrs);
    apply(a, [id], brush, brush !== 'fold' && Math.abs(a[brush]![id] - freq) < 1e-9 ? 0 : freq);
    save(a);
  };
  const setFromText = () => {
    const r = tryParseRange(text);
    if (!r.ok) return;
    const a = copy(arrs);
    for (let i = 0; i < NUM_COMBOS; i++) if (r.weights[i] > 0 && suitOk(i)) apply(a, [i], brush, freq * r.weights[i]);
    save(a);
  };
  const clearAction = () => { const a = copy(arrs); if (brush === 'fold') { for (const k of live) a[k]!.fill(0); } else a[brush]!.fill(0); save(a); };

  // per-action totals and the hand-class breakdown
  const table = useMemo(() => {
    const rows = HAND_GROUPS.map(() => ({ by: {} as Record<string, number> }));
    const tot: Record<string, number> = {};
    for (let cls = 0; cls < 169; cls++) {
      const g = GROUP_OF_CLASS[cls];
      for (const id of CLASS_COMBOS[cls]) {
        let used = 0;
        for (const k of live) { const f = arrs[k]![id]; used += f; rows[g].by[k] = (rows[g].by[k] ?? 0) + f; tot[k] = (tot[k] ?? 0) + f; }
        const rest = Math.max(0, 1 - used);
        rows[g].by.fold = (rows[g].by.fold ?? 0) + rest; tot.fold = (tot.fold ?? 0) + rest;
      }
    }
    return { rows, tot };
  }, [arrs, live.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const restLabel = hasFold ? 'Fold' : 'Not marked';
  const cols: { k: string; label: string; color: string }[] = [...live.map((k) => ({ k, label: acts.find((a) => a.action === k)!.label, color: ACTION_COLOR[k] })), { k: 'fold', label: restLabel, color: ACTION_COLOR.fold }];

  const cellBars = (cls: number) => {
    const ids = CLASS_COMBOS[cls];
    const parts = live.map((k) => ({ k, v: ids.reduce((t, id) => t + arrs[k]![id], 0) / ids.length }));
    return parts.filter((p) => p.v > 1e-9);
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
                <div key={cls} data-cls={cls} className={`cell ${classKind(cls) === 'pair' ? 'pair' : ''} ${focus === cls ? 'sel' : ''}`} title={`${name}: ${cellBars(cls).map((p) => `${acts.find((a) => a.action === p.k)?.label} ${Math.round(p.v * 100)}%`).join(', ') || restLabel}`}
                  onPointerDown={(e) => { (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); setFocus(cls); paint(cls, true); }}
                  onPointerEnter={(e) => { if (e.buttons & 1 && stroke.current) paint(cls, false); }}>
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
                      <button key={id} className="small pfc-combo" onClick={() => clickCombo(id)} title={parts.map((p) => `${acts.find((a) => a.action === p.k)?.label} ${Math.round(p.v * 100)}%`).join(', ') || restLabel}>
                        <span className="mono">{comboToPretty(id)}</span>
                        <span className="pfc-mini">{parts.map((p) => <i key={p.k} style={{ width: `${p.v * 100}%`, background: ACTION_COLOR[p.k] }} />)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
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
              <thead><tr><th>Hand class</th>{cols.map((c) => <th key={c.k} style={{ textAlign: 'right' }}><i className="sw" style={{ background: c.color }} />{c.label}</th>)}</tr></thead>
              <tbody>
                {HAND_GROUPS.map((g, i) => (
                  <tr key={g}><td>{g} <span className="muted">({GROUP_COMBOS[i]})</span></td>{cols.map((c) => <td key={c.k} className="mono" style={{ textAlign: 'right' }}>{(table.rows[i].by[c.k] ?? 0).toFixed(1)}</td>)}</tr>
                ))}
                <tr className="tot"><td>Total combos</td>{cols.map((c) => <td key={c.k} className="mono" style={{ textAlign: 'right' }}>{(table.tot[c.k] ?? 0).toFixed(1)}</td>)}</tr>
                <tr className="tot"><td>% of all hands</td>{cols.map((c) => <td key={c.k} className="mono" style={{ textAlign: 'right' }}>{(((table.tot[c.k] ?? 0) / NUM_COMBOS) * 100).toFixed(1)}%</td>)}</tr>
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
      </div>
    </Modal>
  );
}
