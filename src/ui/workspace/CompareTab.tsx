import { useMemo, useState } from 'react';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { replay, maskFor } from '../../engine/session';
import { rangeStats, effectiveWeights } from '../../engine/range';
import { compareRanges, SCENARIOS, applyScenario } from '../../engine/compare';
import { parseRange, tryParseRange } from '../../engine/parser';
import { referenceWeights } from '../../engine/solver';
import { summarizeBuckets } from '../../engine/buckets';
import { comboToPretty } from '../../engine/combos';
import { RangeMatrix } from '../RangeMatrix';
import { BucketBar, pct, num } from '../common';

export function CompareTab() {
  const [tab, setTab] = useState<'lines' | 'predict' | 'scenario'>('predict');
  return (
    <div className="col">
      <div className="tabs">
        <button className={tab === 'predict' ? 'active' : ''} onClick={() => setTab('predict')}>Predicted vs reference</button>
        <button className={tab === 'lines' ? 'active' : ''} onClick={() => setTab('lines')}>Alternative lines</button>
        <button className={tab === 'scenario' ? 'active' : ''} onClick={() => setTab('scenario')}>Scenarios</button>
      </div>
      {tab === 'lines' && <LinesCompare />}
      {tab === 'predict' && <PredictCompare />}
      {tab === 'scenario' && <ScenarioCompare />}
    </div>
  );
}

function LinesCompare() {
  const ws = useWS();
  const { session, pos, opts } = ws;
  const [la, setLa] = useState(session.activeLine);
  const [lb, setLb] = useState(session.lines.find((l) => l.id !== session.activeLine)?.id ?? session.activeLine);
  const res = useMemo(() => [la, lb].map((id) => {
    const r = replay({ ...session, activeLine: id }, opts);
    const last = r.snapshots[r.snapshots.length - 1];
    const mask = maskFor(session, last.board, pos);
    return { r, last, mask, w: last.ranges[pos] ? effectiveWeights(last.ranges[pos], mask) : null };
  }), [la, lb, session, pos, opts]);
  if (session.lines.length < 2) return <div className="muted">Create an alternative line with “Branch here” in the timeline, then compare the resulting ranges.</div>;
  const cmp = res[0].w && res[1].w ? compareRanges(res[1].w, res[0].w, null) : null;
  return (
    <div className="col">
      <div className="row">
        <select value={la} onChange={(e) => setLa(e.target.value)}>{session.lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select> vs
        <select value={lb} onChange={(e) => setLb(e.target.value)}>{session.lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        <span className="muted">final {pos} range</span>
      </div>
      <div className="grid2">
        {res.map((x, i) => (
          <div key={i} className="col">
            <div className="small">{x.last.label}{x.r.error && <span className="err"> (stops: {x.r.error.message})</span>}</div>
            {x.w && <RangeMatrix weights={x.w} mask={x.mask} mode="weight" selected={[]} onSelect={() => {}} label={`line ${i + 1}`} />}
            {x.w && <div className="small mono">{rangeStats(x.w, x.mask).weightedCombos.toFixed(1)} weighted combos</div>}
          </div>
        ))}
      </div>
      {cmp && <div className="small">Similarity (Σmin/Σmax): <b>{pct(cmp.similarity)}</b>. Largest class differences: {cmp.classDiffs.slice(0, 8).map((d) => `${d.name} ${d.diff > 0 ? '+' : ''}${d.diff.toFixed(2)}`).join(', ')}</div>}
    </div>
  );
}

function PredictCompare() {
  const app = useApp();
  const ws = useWS();
  const [predText, setPredText] = useState('');
  const [refKind, setRefKind] = useState<'solver' | 'preset'>('solver');
  const [refId, setRefId] = useState('');
  const est = effectiveWeights(ws.weights, ws.mask);
  const pred = predText.trim() ? tryParseRange(predText) : null;
  const refW = useMemo(() => {
    if (refKind === 'solver') { const r = app.solverRefs.find((x) => x.id === refId); return r ? referenceWeights(r, ws.pos) : null; }
    const p = app.presets.find((x) => x.id === refId);
    return p ? parseRange(p.notation) : null;
  }, [refKind, refId, app.solverRefs, app.presets, ws.pos]);
  const predW = pred && pred.ok ? effectiveWeights(pred.weights, ws.mask) : null;
  const vsEst = predW ? compareRanges(predW, est, ws.mask, { assignments: ws.assignments }) : null;
  const vsRef = predW && refW ? compareRanges(predW, effectiveWeights(refW, ws.mask), ws.mask, { assignments: ws.assignments }) : null;
  const estVsRef = refW ? compareRanges(est, effectiveWeights(refW, ws.mask), ws.mask, { assignments: ws.assignments }) : null;
  return (
    <div className="col">
      <div className="small">Three layers for <b>{ws.pos}</b> at step {ws.idx}: (1) your predicted range, (2) an imported solver reference (or library preset), (3) RangeLab's estimated real-world range (the tracked range).</div>
      <label>1 · Your predicted range (notation):</label>
      <textarea rows={2} value={predText} onChange={(e) => setPredText(e.target.value)} placeholder="e.g. KQs,KJs,K8s,88,44,AsQs,JsTs,9s8s:0.5 …" />
      {pred && !pred.ok && <div className="err small">{pred.error}</div>}
      <div className="row">
        <label>2 · Reference</label>
        <select value={refKind} onChange={(e) => { setRefKind(e.target.value as 'solver' | 'preset'); setRefId(''); }}><option value="solver">Solver import</option><option value="preset">Library preset</option></select>
        <select value={refId} onChange={(e) => setRefId(e.target.value)}>
          <option value="">none</option>
          {(refKind === 'solver' ? app.solverRefs.map((r) => ({ id: r.id, name: `${r.name} (${r.board || 'preflop'})` })) : app.presets.map((p) => ({ id: p.id, name: p.name }))).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </div>
      {refKind === 'solver' && !app.solverRefs.length && <div className="muted small">No solver data imported yet (Solver screen). RangeLab never fabricates solver output.</div>}
      {vsEst && <Report title="Your prediction vs estimated range (3)" r={vsEst} />}
      {vsRef && <Report title="Your prediction vs reference (2)" r={vsRef} />}
      {estVsRef && <Report title="Estimated live range (3) vs reference (2)" r={estVsRef} />}
      <div className="muted small">The estimated range is a model of uncertainty, not the opponent's actual cards.</div>
    </div>
  );
}

function Report({ title, r }: { title: string; r: ReturnType<typeof compareRanges> }) {
  const list = (xs: { combo: number }[]) => xs.slice(0, 24).map((x) => comboToPretty(x.combo)).join(' ') + (xs.length > 24 ? ` … (+${xs.length - 24})` : '');
  return (
    <div className="panel" style={{ background: 'var(--panel2)' }}>
      <h4>{title}</h4>
      <div className="kv">
        <span>Similarity</span><span><b>{pct(r.similarity)}</b> ({num(r.predictedWeight, 1)} vs {num(r.referenceWeight, 1)} weighted combos)</span>
        <span>Incorrectly eliminated</span><span className="mono small">{r.eliminated.length} {list(r.eliminated)}</span>
        <span>Overestimated</span><span className="mono small">{r.overestimated.length} {list(r.overestimated)}</span>
        <span>Underestimated</span><span className="mono small">{r.underestimated.length} {list(r.underestimated)}</span>
        <span>Excess (not in ref.)</span><span className="mono small">{r.excess.length} {list(r.excess)}</span>
        <span>Overlooked bluffs</span><span className="mono small">{r.overlookedBluffs.length} {r.overlookedBluffs.slice(0, 16).map(comboToPretty).join(' ')}</span>
        <span>Overlooked value</span><span className="mono small">{r.overlookedValue.length} {r.overlookedValue.slice(0, 16).map(comboToPretty).join(' ')}</span>
      </div>
      {r.bucketErrors && <div className="small" style={{ marginTop: 4 }}>Bucket shares (yours / ref): {Object.entries(r.bucketErrors).map(([b, v]) => `${b} ${pct(v.pred, 0)}/${pct(v.ref, 0)}`).join(' · ')}</div>}
    </div>
  );
}

function ScenarioCompare() {
  const ws = useWS();
  const [sid, setSid] = useState(SCENARIOS[0].id);
  if (!ws.assignments) return <div className="muted">Scenarios adjust buckets, so they need a board.</div>;
  const sc = SCENARIOS.find((s) => s.id === sid)!;
  const base = effectiveWeights(ws.weights, ws.mask);
  const adj = applyScenario(base, ws.assignments, sc.mult);
  const sb = summarizeBuckets(ws.assignments, base, ws.mask), sa = summarizeBuckets(ws.assignments, adj, ws.mask);
  return (
    <div className="col">
      <select value={sid} onChange={(e) => setSid(e.target.value)}>{SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <div className="small muted">{sc.note} — hypothetical multipliers applied to {ws.pos}'s current range (not saved).</div>
      <div className="grid2">
        <div><div className="small">Baseline ({num(sb.total, 1)}w)</div><BucketBar shares={sb.weighted} /></div>
        <div><div className="small">{sc.name} ({num(sa.total, 1)}w)</div><BucketBar shares={sa.weighted} /></div>
      </div>
      <RangeMatrix weights={adj} mask={ws.mask} mode="bucket" assignments={ws.assignments} selected={[]} onSelect={() => {}} label="scenario range" />
    </div>
  );
}
