import { useState } from 'react';
import { uiConfirm } from '../dialogs';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { FilterExpr, Predicate, filterToEdit, describeFilter, CommitMode } from '../../engine/filters';
import { NUM_COMBOS } from '../../engine/combos';
import { MADE_TAG_LABELS, DRAW_TAG_LABELS, MadeTag, DrawTag } from '../../engine/handinfo';
import { BUCKETS, BUCKET_LABELS, BLOCKER_TAG_LABELS, Bucket, BlockerTag } from '../../engine/buckets';
import { RANK_CHARS, SUIT_SYMBOLS, parseCard } from '../../engine/cards';
import { evId } from '../../engine/factory';

type PKey = Predicate['p'];
const SIMPLE: [PKey, string][] = [
  ['pair', 'Pocket pairs'], ['suited', 'Suited'], ['offsuit', 'Offsuit'], ['broadway', 'Broadway'], ['suitedConnector', 'Suited connectors'],
  ['suitedGapper', 'Suited one-gappers'], ['suitedAce', 'Suited aces'], ['anyFlushDraw', 'Flush draws'], ['anyStraightDraw', 'Straight draws'],
  ['anyBackdoor', 'Backdoor draws'], ['missedDraw', 'Missed draws'], ['nut', 'Nut hands'], ['nonNut', 'Non-nut hands'], ['bluffCatcher', 'Bluff catchers (SDV/thin)'],
];

function defaultPred(p: PKey): Predicate {
  switch (p) {
    case 'made': return { p, tag: 'topPair' };
    case 'draw': return { p, tag: 'oesd' };
    case 'bucket': return { p, bucket: 'air' };
    case 'blocker': return { p, tag: 'nutBlocker' };
    case 'containsCard': return { p, card: 51 };
    case 'containsSuit': return { p, suit: 3 };
    case 'containsRank': return { p, rank: 12 };
    case 'weight': case 'equity': case 'actionFreq': return { p, op: '>=', value: 0.2 };
    case 'notation': return { p, text: 'AK,AQs' };
    default: return { p } as Predicate;
  }
}

const EXAMPLE: FilterExpr = { op: 'and', children: [
  { op: 'pred', pred: { p: 'containsSuit', suit: 3 } },
  { op: 'or', children: [{ op: 'pred', pred: { p: 'draw', tag: 'gutshot' } }, { op: 'pred', pred: { p: 'anyFlushDraw' } }] },
  { op: 'pred', pred: { p: 'weight', op: '>=', value: 0.2 } },
] };

export function FiltersTab() {
  const app = useApp();
  const ws = useWS();
  const expr = app.filter ?? { op: 'and', children: [] };
  const setExpr = (e: FilterExpr | null) => app.set({ filter: e });
  const [mode, setMode] = useState<CommitMode>('keepMatching');
  const [scale, setScale] = useState(0.5);
  let n = 0, w = 0, tw = 0;
  if (ws.filterMatch) for (let i = 0; i < NUM_COMBOS; i++) if (ws.mask[i]) { tw += ws.weights[i]; if (ws.filterMatch[i] && ws.weights[i] > 0) { n++; w += ws.weights[i]; } }
  const commit = async () => {
    if (!ws.filterMatch) return;
    const f = filterToEdit(ws.filterMatch, mode, scale);
    const changed: [number, number][] = [];
    for (let i = 0; i < NUM_COMBOS; i++) if (f[i] !== 1 && ws.weights[i] > 0) changed.push([i, f[i]]);
    const what = mode === 'keepMatching' ? 'keep only matching combos' : mode === 'removeMatching' ? 'remove matching combos' : `scale matching combos ×${scale}`;
    if (!(await uiConfirm(`Permanent, recorded in the hand history: ${what} for ${ws.pos}. ${changed.length} combos change.`, { title: 'Commit filter?', ok: 'Commit' }))) return;
    ws.insertEvent({ id: evId(), kind: 'rangeEdit', position: ws.pos, factor: changed, reason: `Filter commit (${what}): ${describeFilter(expr)}` });
    app.notify('Filter committed as a range edit event');
  };
  return (
    <div className="col">
      <div className="notice info small">Filters only change what you SEE. Underlying weights change only when you press “Commit”, which records an undoable event.</div>
      <div className="row">
        <button className="small" onClick={() => setExpr(EXAMPLE)}>Load example (♠ AND (gutshot OR FD) AND weight ≥ 20%)</button>
        <button className="small" onClick={() => setExpr(null)}>Clear filter</button>
        <label><input type="checkbox" checked={app.hideFiltered} onChange={(e) => app.set({ hideFiltered: e.target.checked })} /> Dim non-matching cells</label>
      </div>
      <Node node={expr} onChange={(e) => setExpr(e)} root />
      {app.filter && (
        <>
          <div className="mono small">{describeFilter(expr)}</div>
          <div>Matches <b>{n}</b> live combos · <b>{w.toFixed(2)}</b> weighted ({tw > 0 ? ((w / tw) * 100).toFixed(1) : 0}% of {ws.pos}'s range)</div>
          <div className="row panel" style={{ borderColor: 'var(--danger)' }}>
            <select value={mode} onChange={(e) => setMode(e.target.value as CommitMode)}>
              <option value="keepMatching">Keep only matching</option>
              <option value="removeMatching">Remove matching</option>
              <option value="scaleMatching">Scale matching</option>
            </select>
            {mode === 'scaleMatching' && <input type="number" min={0} max={1} step={0.05} value={scale} onChange={(e) => setScale(Number(e.target.value))} />}
            <button className="danger" onClick={commit}>Commit to range (permanent)</button>
          </div>
        </>
      )}
    </div>
  );
}

function Node({ node, onChange, onRemove, root }: { node: FilterExpr; onChange: (e: FilterExpr) => void; onRemove?: () => void; root?: boolean }) {
  if (node.op === 'pred') return <PredEditor pred={node.pred} onChange={(p) => onChange({ op: 'pred', pred: p })} onRemove={onRemove} onNot={() => onChange({ op: 'not', child: node })} />;
  if (node.op === 'not') {
    return (
      <div className="filter-node">
        <div className="row"><b>NOT</b><button className="small" onClick={() => onChange(node.child)}>remove NOT</button>{onRemove && <button className="small" onClick={onRemove}>✕</button>}</div>
        <Node node={node.child} onChange={(c) => onChange({ op: 'not', child: c })} />
      </div>
    );
  }
  const set = (i: number, c: FilterExpr) => onChange({ ...node, children: node.children.map((x, j) => (j === i ? c : x)) });
  const rm = (i: number) => onChange({ ...node, children: node.children.filter((_, j) => j !== i) });
  return (
    <div className="filter-node">
      <div className="row">
        <select value={node.op} onChange={(e) => onChange({ ...node, op: e.target.value as 'and' | 'or' })}><option value="and">ALL of (AND)</option><option value="or">ANY of (OR)</option></select>
        <select value="" onChange={(e) => { if (e.target.value) onChange({ ...node, children: [...node.children, { op: 'pred', pred: defaultPred(e.target.value as PKey) }] }); }}>
          <option value="">+ condition…</option>
          {SIMPLE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          <option value="made">Made hand…</option><option value="draw">Draw type…</option><option value="bucket">Six-bucket…</option>
          <option value="blocker">Blocker property…</option><option value="containsCard">Contains card…</option><option value="containsSuit">Contains suit…</option>
          <option value="containsRank">Contains rank…</option><option value="weight">Weight threshold…</option><option value="equity">Equity threshold…</option>
          <option value="actionFreq">Last action frequency…</option><option value="notation">Hand list (notation)…</option>
        </select>
        <button className="small" onClick={() => onChange({ ...node, children: [...node.children, { op: node.op === 'and' ? 'or' : 'and', children: [] }] })}>+ group</button>
        {!root && <button className="small" onClick={() => onChange({ op: 'not', child: node })}>NOT</button>}
        {onRemove && <button className="small" onClick={onRemove}>✕</button>}
      </div>
      {node.children.map((c, i) => <Node key={i} node={c} onChange={(x) => set(i, x)} onRemove={() => rm(i)} />)}
    </div>
  );
}

function PredEditor({ pred, onChange, onRemove, onNot }: { pred: Predicate; onChange: (p: Predicate) => void; onRemove?: () => void; onNot: () => void }) {
  const label = SIMPLE.find(([k]) => k === pred.p)?.[1];
  return (
    <div className="row filter-node">
      {label && <span>{label}</span>}
      {pred.p === 'made' && <select value={pred.tag} onChange={(e) => onChange({ ...pred, tag: e.target.value as MadeTag })}>{Object.entries(MADE_TAG_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
      {pred.p === 'draw' && <select value={pred.tag} onChange={(e) => onChange({ ...pred, tag: e.target.value as DrawTag })}>{Object.entries(DRAW_TAG_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
      {pred.p === 'bucket' && <select value={pred.bucket} onChange={(e) => onChange({ ...pred, bucket: e.target.value as Bucket })}>{BUCKETS.map((b) => <option key={b} value={b}>{BUCKET_LABELS[b]}</option>)}</select>}
      {pred.p === 'blocker' && <select value={pred.tag} onChange={(e) => onChange({ ...pred, tag: e.target.value as BlockerTag })}>{Object.entries(BLOCKER_TAG_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
      {pred.p === 'containsCard' && <span>contains <input defaultValue="As" style={{ width: 50 }} onBlur={(e) => { try { onChange({ ...pred, card: parseCard(e.target.value) }); } catch { /* keep */ } }} /></span>}
      {pred.p === 'containsSuit' && <span>contains <select value={pred.suit} onChange={(e) => onChange({ ...pred, suit: Number(e.target.value) })}>{SUIT_SYMBOLS.map((s, i) => <option key={i} value={i}>{s}</option>)}</select></span>}
      {pred.p === 'containsRank' && <span>contains <select value={pred.rank} onChange={(e) => onChange({ ...pred, rank: Number(e.target.value) })}>{RANK_CHARS.split('').map((r, i) => <option key={i} value={i}>{r}</option>)}</select></span>}
      {(pred.p === 'weight' || pred.p === 'equity' || pred.p === 'actionFreq') && (
        <span>{pred.p === 'actionFreq' ? 'P(last action)' : pred.p} <select value={pred.op} onChange={(e) => onChange({ ...pred, op: e.target.value as '>=' | '<=' })}><option>{'>='}</option><option>{'<='}</option></select>
          <input type="number" min={0} max={100} value={Math.round(pred.value * 100)} onChange={(e) => onChange({ ...pred, value: Number(e.target.value) / 100 })} style={{ width: 60 }} />%</span>
      )}
      {pred.p === 'notation' && <span>in <input defaultValue={pred.text} onBlur={(e) => onChange({ ...pred, text: e.target.value })} /></span>}
      <button className="small" onClick={onNot}>NOT</button>
      {onRemove && <button className="small" onClick={onRemove}>✕</button>}
    </div>
  );
}
