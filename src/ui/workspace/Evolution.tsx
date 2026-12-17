import { useMemo, useState } from 'react';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { maskFor, bucketsAt } from '../../engine/session';
import { rangeStats, normalize } from '../../engine/range';
import { NUM_COMBOS, comboToPretty } from '../../engine/combos';
import { summarizeBuckets } from '../../engine/buckets';
import { BucketBar, pct } from '../common';

export function Evolution() {
  const app = useApp();
  const ws = useWS();
  const { snaps, session, pos } = ws;
  const [detail, setDetail] = useState<number | null>(null);
  const rows = useMemo(() => snaps.map((s, k) => {
    const mask = maskFor(session, s.board, pos);
    const st = rangeStats(s.ranges[pos], mask);
    let eliminated = 0, reduced = 0, impossibleNow = 0;
    if (k > 0) {
      const prev = snaps[k - 1];
      const pmask = maskFor(session, prev.board, pos);
      for (let i = 0; i < NUM_COMBOS; i++) {
        const before = pmask[i] ? prev.ranges[pos][i] : 0;
        const after = mask[i] ? s.ranges[pos][i] : 0;
        if (before > 0 && after === 0) { eliminated++; if (!mask[i]) impossibleNow++; }
        else if (after < before - 1e-12) reduced++;
      }
    }
    return { k, label: s.label, st, eliminated, reduced, impossibleNow };
  }), [snaps, session, pos]);
  return (
    <div className="col">
      <h3>Range evolution — {pos}</h3>
      <div className="scroll" style={{ maxHeight: 360 }}>
        <table className="t">
          <thead><tr><th>#</th><th>Event</th><th className="num">Raw</th><th className="num">Weighted</th><th className="num">% hands</th><th className="num" title="Live combos that became 0 (incl. card removal)">Elim.</th><th className="num" title="Combos whose weight decreased but stay > 0">Reduced</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.k} className={`clickable ${r.k === ws.idx ? 'sel' : ''}`} onClick={() => app.set({ cursor: r.k === snaps.length - 1 ? null : r.k })}>
                <td className="mono">{r.k}</td>
                <td>{r.label}</td>
                <td className="num">{r.st.rawCombos}</td>
                <td className="num">{r.st.weightedCombos.toFixed(1)}</td>
                <td className="num">{pct(r.st.percentOfAllHands)}</td>
                <td className="num" title={r.impossibleNow ? `${r.impossibleNow} by card removal` : ''}>{r.k ? r.eliminated : ''}</td>
                <td className="num">{r.k ? r.reduced : ''}</td>
                <td>{r.k > 0 && <button className="small" onClick={(e) => { e.stopPropagation(); setDetail(detail === r.k ? null : r.k); }}>{detail === r.k ? 'Hide' : 'Detail'}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {detail !== null && detail < snaps.length && <StepDetail k={detail} />}
      <div className="muted small">Raw = combos with weight &gt; 0 after card removal. Weighted = Σ weights. % hands = weighted ÷ 1,326. Weights are never rounded internally.</div>
    </div>
  );
}

function StepDetail({ k }: { k: number }) {
  const ws = useWS();
  const { snaps, session, pos, opts } = ws;
  const before = snaps[k - 1], after = snaps[k];
  const data = useMemo(() => {
    const mb = maskFor(session, before.board, pos), ma = maskFor(session, after.board, pos);
    const nb = normalize(before.ranges[pos], mb), na = normalize(after.ranges[pos], ma);
    const movers: { i: number; d: number; b: number; a: number }[] = [];
    for (let i = 0; i < NUM_COMBOS; i++) { const d = na[i] - nb[i]; if (Math.abs(d) > 1e-6) movers.push({ i, d, b: nb[i], a: na[i] }); }
    movers.sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
    const ab = bucketsAt(session, before, pos, opts), aa = bucketsAt(session, after, pos, opts);
    return {
      movers: movers.slice(0, 12),
      bb: ab ? summarizeBuckets(ab, before.ranges[pos], mb) : null,
      ba: aa ? summarizeBuckets(aa, after.ranges[pos], ma) : null,
    };
  }, [before, after, session, pos, opts]);
  const ch = after.changes.find((c) => c.position === pos);
  return (
    <div className="panel" style={{ background: 'var(--panel2)' }}>
      <h4>Step {k}: {after.label}</h4>
      {ch && <ul className="small" style={{ margin: '0 0 6px', paddingLeft: 18 }}>{ch.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>}
      {!ch && after.event?.kind === 'board' && <div className="small">Board card(s) only remove combos physically (card removal); no weights were multiplied.</div>}
      {data.bb && data.ba && (
        <div className="grid2">
          <div><div className="small muted">Buckets before</div><BucketBar shares={data.bb.weighted} /></div>
          <div><div className="small muted">Buckets after</div><BucketBar shares={data.ba.weighted} /></div>
        </div>
      )}
      <div className="small muted" style={{ marginTop: 6 }}>Largest changes in normalized probability (share of the range):</div>
      <table className="t">
        <thead><tr><th>Combo</th><th className="num">Before</th><th className="num">After</th><th className="num">Δ</th></tr></thead>
        <tbody>{data.movers.map((m) => <tr key={m.i}><td className="mono">{comboToPretty(m.i)}</td><td className="num">{pct(m.b, 3)}</td><td className="num">{pct(m.a, 3)}</td><td className={`num ${m.d > 0 ? 'ok' : 'err'}`}>{m.d > 0 ? '+' : ''}{(m.d * 100).toFixed(3)}%</td></tr>)}</tbody>
      </table>
    </div>
  );
}
