import { useMemo } from 'react';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { CLASS_COMBOS, CLASS_NAMES, NUM_COMBOS, comboToPretty } from '../../engine/combos';
import { explainCombo } from '../../engine/session';
import { BUCKETS, BUCKET_LABELS, Bucket, tagLabel } from '../../engine/buckets';
import { rangeToNotation } from '../../engine/parser';
import { evId } from '../../engine/factory';
import { pct } from '../common';

export function Inspector() {
  const app = useApp();
  const ws = useWS();
  const { weights, mask, assignments, filterMatch, snaps, idx, session, pos } = ws;
  const combos = useMemo(() => app.selClasses.flatMap((c) => CLASS_COMBOS[c]), [app.selClasses]);
  const total = useMemo(() => { let t = 0; for (let i = 0; i < NUM_COMBOS; i++) if (mask[i]) t += weights[i]; return t; }, [weights, mask]);
  const changes = snaps.slice(1, idx + 1).flatMap((s) => s.changes.filter((c) => c.position === pos).map((c) => ({ c, label: s.label })));
  const setWeight = (combo: number, w: number) => {
    const raw = new Float64Array(weights);
    raw[combo] = Math.max(0, Math.min(1, w));
    ws.insertEvent({ id: evId(), kind: 'setRange', position: pos, notation: rangeToNotation(raw), reason: `Manual weight ${comboToPretty(combo)} → ${pct(raw[combo])}` });
  };
  const override = (combo: number, b: Bucket | '') => app.updateSession((x) => {
    const m = { ...(x.bucketOverrides[pos] ?? {}) };
    if (b) m[combo] = b; else delete m[combo];
    x.bucketOverrides = { ...x.bucketOverrides, [pos]: m };
    return x;
  });
  const sel = app.selCombo;
  return (
    <div className="col">
      <h3>Combination inspector — {pos}</h3>
      {!combos.length && <div className="muted">Select one or more matrix cells to inspect their individual suit combinations.</div>}
      {combos.length > 0 && (
        <div className="scroll" style={{ maxHeight: 360 }}>
          <table className="t">
            <thead>
              <tr>
                <th>Combo</th><th>State</th><th className="num" title="Current weight (fraction of a full combo)">Weight</th>
                <th className="num" title="Weight ÷ sum of all current weights">% range</th>
                <th className="num" title="Weight at hand start">Start</th>
                <th>Hand</th><th>Bucket</th><th className="num">Equity</th><th title="P(action | combo) for each recorded action">Action history</th>
              </tr>
            </thead>
            <tbody>
              {combos.map((i) => {
                const a = assignments?.[i];
                const possible = mask[i] === 1;
                const state = !possible ? 'Impossible' : filterMatch && !filterMatch[i] ? (weights[i] > 0 ? 'Live · hidden by filter' : 'Zero · hidden') : weights[i] > 0 ? 'Live' : 'Zero weight';
                const eq = ws.equity?.values[i];
                return (
                  <tr key={i} className={`clickable ${sel === i ? 'sel' : ''}`} onClick={() => app.set({ selCombo: i })}>
                    <td className="mono">{comboToPretty(i)}</td>
                    <td className={!possible ? 'muted' : ''}>{state}</td>
                    <td className="num">
                      {possible ? (
                        <input type="number" min={0} max={100} step={1} defaultValue={+(weights[i] * 100).toFixed(2)} key={`${i}-${weights[i]}`} style={{ width: 64 }}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={(e) => { const v = Number(e.target.value) / 100; if (Math.abs(v - weights[i]) > 1e-9) setWeight(i, v); }}
                          aria-label={`Weight of ${comboToPretty(i)} in percent`} />
                      ) : '—'}
                    </td>
                    <td className="num">{possible && total > 0 ? pct(weights[i] / total, 2) : '—'}</td>
                    <td className="num">{pct(snaps[0].ranges[pos][i], 0)}</td>
                    <td>{a ? <>{a.info.label}{a.info.draws.length ? <span className="muted"> + {a.info.draws.map((d) => tagLabel(d)).join(', ')}</span> : null}</> : <span className="muted">{possible ? 'preflop' : ''}</span>}</td>
                    <td>
                      {a && (
                        <select value={session.bucketOverrides[pos]?.[i] ?? ''} onClick={(e) => e.stopPropagation()} onChange={(e) => override(i, e.target.value as Bucket | '')} title={a.reason} style={{ maxWidth: 110 }}>
                          <option value="">{session.bucketOverrides[pos]?.[i] ? 'Use engine bucket' : `${BUCKET_LABELS[a.bucket]} (engine)`}</option>
                          {BUCKETS.map((b) => <option key={b} value={b}>Override: {BUCKET_LABELS[b]}</option>)}
                        </select>
                      )}
                    </td>
                    <td className="num">{eq !== undefined && !Number.isNaN(eq) ? pct(eq) : '—'}</td>
                    <td className="mono small">{changes.map(({ c }, k) => <span key={k} title={c.label}>×{(c.factor[i] * 100).toFixed(0)}% </span>)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {sel !== null && (
        <div className="panel" style={{ background: 'var(--panel2)' }}>
          <h4>Why does {comboToPretty(sel)} have this weight?</h4>
          <ol style={{ margin: 0, paddingLeft: 18 }}>
            {explainCombo(session, snaps, idx, pos, sel).map((l, k) => <li key={k}>{l}</li>)}
          </ol>
          {assignments?.[sel] && (
            <>
              <h4 style={{ marginTop: 8 }}>Bucket: {BUCKET_LABELS[assignments[sel]!.bucket]}</h4>
              <div>{assignments[sel]!.reason}</div>
              <div className="small muted">Tags: {assignments[sel]!.tags.map(tagLabel).join(', ') || 'none'}</div>
            </>
          )}
          <div className="small muted" style={{ marginTop: 6 }}>Explanations are deterministic restatements of the calculations above. Bucket logic and auto action models are transparent study heuristics, not solver output.</div>
        </div>
      )}
      {app.selClasses.length > 0 && <div className="small muted">Selected: {app.selClasses.map((c) => CLASS_NAMES[c]).join(', ')}</div>}
    </div>
  );
}
