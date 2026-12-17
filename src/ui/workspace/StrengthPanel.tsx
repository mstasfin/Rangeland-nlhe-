import { useMemo } from 'react';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { strengthAll, strengthMatches, MADE_CATS, DRAW_CATS } from '../../engine/strength';
import { keyColor } from '../drillColors';
import { evId } from '../../engine/factory';
import { Tip } from '../common';

const Funnel = ({ color }: { color: string | null }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
    <path d="M1.5 2h13l-5 6.2V14l-3-1.6V8.2z" fill={color ?? 'none'} stroke={color ?? 'currentColor'} strokeWidth="1.3" strokeLinejoin="round" />
  </svg>
);

/**
 * Hand-strength breakdown of the viewed seat's range on the current board, with a filter toggle per row.
 * Toggled rows colour their combos in the matrix; "Keep only" / "Remove" record the filter as a range edit
 * at this step, so the turn and river breakdowns are computed on the filtered range.
 */
export function StrengthPanel() {
  const app = useApp();
  const ws = useWS();
  const board = ws.snap.board;
  const street = ws.snap.street;
  const data = useMemo(() => {
    const s = strengthAll(board);
    if (!s) return null;
    const made = new Float64Array(MADE_CATS.length), madeR = new Int32Array(MADE_CATS.length);
    const draws = new Float64Array(DRAW_CATS.length), drawsR = new Int32Array(DRAW_CATS.length);
    let total = 0, totalR = 0;
    for (let i = 0; i < 1326; i++) {
      if (!ws.mask[i] || !(ws.weights[i] > 0) || s.made[i] < 0) continue;
      const w = ws.weights[i];
      total += w; totalR++;
      made[s.made[i]] += w; madeR[s.made[i]]++;
      for (let k = 0; k < DRAW_CATS.length; k++) if (s.draws[i] & (1 << k)) { draws[k] += w; drawsR[k]++; }
    }
    return { s, made, madeR, draws, drawsR, total, totalR };
  }, [board, ws.mask, ws.weights]);
  const keys = app.highlight && app.highlight.pos === ws.pos ? app.highlight.keys : [];
  const zKeys = keys.filter((k) => k.startsWith('z:'));
  const matched = useMemo(() => {
    if (!data || !zKeys.length) return null;
    const m = new Uint8Array(1326);
    let w = 0, r = 0;
    for (let i = 0; i < 1326; i++) {
      if (!ws.mask[i] || !(ws.weights[i] > 0) || data.s.made[i] < 0) continue;
      if (zKeys.some((k) => strengthMatches(data.s, i, k))) { m[i] = 1; w += ws.weights[i]; r++; }
    }
    return { m, w, r };
  }, [data, zKeys.join(), ws.mask, ws.weights]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <div className="panel strength"><div className="muted small">Hand-strength breakdown: deal a flop to see how {ws.pos}'s range hits the board.</div></div>;
  if (data.totalR === 0) return <div className="panel strength"><div className="muted small">{ws.pos} has no combos left on this board.</div></div>;

  const toggle = (k: string) => {
    const next = keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k];
    app.set({ highlight: next.length ? { pos: ws.pos, keys: next } : null, viewPos: ws.pos });
  };
  const clearZ = () => { const next = keys.filter((k) => !k.startsWith('z:')); app.set({ highlight: next.length ? { pos: ws.pos, keys: next } : null }); };
  const names = zKeys.map((k) => { const [, t, v] = k.split(':'); return t === 'm' ? MADE_CATS[Number(v)].label : DRAW_CATS[Number(v)].label; });
  const commit = (keep: boolean) => {
    if (!matched) return;
    const factor: [number, number][] = [];
    for (let i = 0; i < 1326; i++) {
      if (!ws.mask[i] || !(ws.weights[i] > 0) || data.s.made[i] < 0) continue;
      if (keep ? !matched.m[i] : matched.m[i]) factor.push([i, 0]);
    }
    if (!factor.length) { app.notify('Nothing to change'); return; }
    ws.insertEvent({ id: evId(), kind: 'rangeEdit', position: ws.pos, factor, reason: `${street[0].toUpperCase()}${street.slice(1)} filter: ${keep ? 'keep only' : 'remove'} ${names.join(' + ')}` });
    clearZ();
  };
  const row = (key: string, label: string, w: number, r: number, color: string, note?: string) => {
    const on = keys.includes(key);
    const p = data.total > 0 ? w / data.total : 0;
    return (
      <div key={key} className={`srow ${on ? 'on' : ''} ${r === 0 ? 'zero' : ''}`} title={note}>
        <button className="funnel" aria-pressed={on} aria-label={`Filter ${label}`} onClick={() => toggle(key)} disabled={r === 0 && !on}><Funnel color={on ? keyColor(key, keys) : null} /></button>
        <span className="slbl">{label}</span>
        <span className="sbar"><i style={{ width: `${(p * 100).toFixed(2)}%`, background: on ? keyColor(key, keys) : color }} /><b>{(p * 100).toFixed(2)}%</b></span>
        <span className="scnt mono" title="weighted combos (raw combos)">{w.toFixed(1)}<span className="muted"> ({r})</span></span>
      </div>
    );
  };
  const distinct = new Set(board.map((c) => c >> 2)).size;
  return (
    <div className="panel strength" data-testid="strength-panel">
      <div className="row">
        <b>Hand strength on the {street}</b>
        <span className="small muted">{ws.pos} · {data.total.toFixed(1)} weighted combos ({data.totalR})</span>
        <Tip text="Every combo of the range counts once in Made hands (they add up to 100%); a combo can also be in several Draw rows. Percent = share of the range's weighted combos. Click a funnel to colour those combos in the matrix (several at once = any of them). Keep only / Remove records the filter as a range edit at this step, so the next street is broken down from the filtered range. Pure card logic, no assumptions." />
      </div>
      <div className="scols">
        <div className="sgrp">
          <div className="small muted">Made hands</div>
          {MADE_CATS.map((c, k) => (c.key === 'weakPair' && distinct <= 3 ? null : row(`z:m:${k}`, c.label, data.made[k], data.madeR[k], 'var(--accent)')))}
        </div>
        <div className="sgrp">
          <div className="small muted">Draws</div>
          {board.length >= 5
            ? <div className="small muted">No draws on the river: every hand is final.</div>
            : DRAW_CATS.map((c, k) => (c.key.startsWith('bdfd') && board.length > 3 ? null : row(`z:d:${k}`, c.label, data.draws[k], data.drawsR[k], 'var(--ok)', c.note)))}
        </div>
      </div>
      <div className="row">
        {matched ? (
          <>
            <span className="small">Filter: <b>{names.join(' or ')}</b> — {matched.w.toFixed(1)} combos ({matched.r}) = <b>{((matched.w / data.total) * 100).toFixed(2)}%</b> of the range</span>
            <span className="spacer" />
            <button className="small primary" onClick={() => commit(true)} title={`Record at this step that ${ws.pos} continues only with these hands`}>Keep only these</button>
            <button className="small danger" onClick={() => commit(false)} title={`Record at this step that ${ws.pos} no longer has these hands`}>Remove these</button>
            <button className="small" onClick={clearZ}>Clear filter</button>
          </>
        ) : <span className="small muted">Click funnels to filter. Keep only / Remove narrows {ws.pos}'s range on the {street}; deal the next street to see the filtered breakdown.</span>}
      </div>
    </div>
  );
}
