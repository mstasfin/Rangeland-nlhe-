import { useEffect, useMemo, useRef, useState } from 'react';
import { CLASS_COMBOS, CLASS_NAMES, NUM_CLASSES, classKind, comboCards, comboToPretty } from '../engine/combos';
import { BucketAssignment, BUCKETS, BUCKET_LABELS, tagLabel } from '../engine/buckets';
import { useApp, type ColorMode } from '../store/app';
import { Modal, PlayingCard } from './common';
import type { Card } from '../engine/cards';
import { drillBucket, DRILL_PARENTS, DRILL_LEAVES, DRILL_LEAF_NOTES, CPFS_TIERS, CPFS_TIER_NOTES, THICK_TYPES } from '../engine/drillBuckets';
import { hlColor } from './drillColors';

export interface MatrixProps {
  weights: Float64Array;
  mask: Uint8Array | null;
  mode: ColorMode;
  assignments?: (BucketAssignment | null)[] | null;
  actionFactor?: Float64Array | null;
  equity?: Float64Array | null;
  /** mask without hero cards: combos possible here but not in `mask` are hero-blocked */
  baseMask?: Uint8Array | null;
  filterMatch?: Uint8Array | null;
  hideFiltered?: boolean;
  selected: number[];
  onSelect: (classes: number[], how: 'replace' | 'add' | 'toggle') => void;
  /** `start` is true for the cell where the press began (a drag then passes false) */
  onPaint?: (cls: number, start: boolean) => void;
  multi?: boolean;
  label?: string;
  /** open the combo pop-up when a single cell is clicked (default: the "combo pop-up" setting) */
  popup?: boolean;
  /** extra action in the pop-up, e.g. "show in inspector" */
  onInspectCombo?: (combo: number) => void;
  /** board shown in the pop-up (and used for the Flop Drill sub-buckets) */
  board?: Card[];
  /** weights after the last preflop action, shown per combo in the pop-up */
  preflopWeights?: Float64Array | null;
  /** range history for the pop-up: one entry per step that changed this range */
  history?: { idx: number; label: string; street: string; weights: Float64Array }[];
  historyIdx?: number;
  onJump?: (idx: number) => void;
  /** open the preflop chart editor on this hand class */
  onChart?: (cls: number) => void;
  /** highlight: a colour per combo (null = not highlighted, drawn dimmed) */
  comboColor?: (string | null)[] | null;
  /** outline / dim cells by comboColor (a highlight); false = colours only (e.g. the sub-bucket colour mode) */
  hlMarks?: boolean;
}

/** bucket colour classes, in the same order as the drill's 6 parents */
const PARENT_BG = ['cpfs', 'thick', 'thin', 'sdv', 'draw', 'air'];

const heat = (x: number) => {
  // 0 -> red, 0.5 -> amber, 1 -> green (hue interpolation)
  const h = Math.max(0, Math.min(1, x)) * 130;
  return `hsl(${h}, 70%, 42%)`;
};

export function RangeMatrix(p: MatrixProps) {
  const drag = useRef<{ active: boolean; seen: Set<number>; tap: boolean }>({ active: false, seen: new Set(), tap: false });
  const popupSetting = useApp((a) => a.settings.comboPopup);
  const cellLabel = useApp((a) => a.settings.cellLabel) ?? 'combos';
  const popupOn = (p.popup ?? popupSetting) && !p.onPaint;
  const [open, setOpen] = useState<number | null>(null);
  const cells = useMemo(() => {
    return CLASS_NAMES.map((name, cls) => {
      const ids = CLASS_COMBOS[cls];
      let possible = 0, sum = 0, matched = 0, avail = 0, eqW = 0, eqS = 0;
      for (const id of ids) {
        if (p.mask && !p.mask[id]) continue;
        possible++;
        sum += p.weights[id];
        if (p.weights[id] > 0) {
          avail++;
          const e = p.equity?.[id];
          if (e !== undefined && !Number.isNaN(e)) { eqW += p.weights[id]; eqS += p.weights[id] * e; }
        }
        if (p.filterMatch?.[id]) matched++;
      }
      const hl = p.comboColor ? ids.some((id) => p.comboColor![id] && (!p.mask || p.mask[id])) : false;
      return { cls, name, ids, possible, avg: possible ? sum / possible : 0, matched, hl, avail, eq: eqW > 0 ? eqS / eqW : null };
    });
  }, [p.weights, p.mask, p.filterMatch, p.comboColor, p.equity]);

  const selSet = new Set(p.selected);

  const cellFromPoint = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest('[data-cls]') as HTMLElement | null;
    return el ? Number(el.dataset.cls) : null;
  };
  const onDown = (e: React.PointerEvent) => {
    const cls = cellFromPoint(e.clientX, e.clientY);
    if (cls === null) return;
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    const how = e.shiftKey || e.metaKey || e.ctrlKey || p.multi ? 'toggle' : 'replace';
    if (how === 'replace' && !p.onPaint && selSet.has(cls)) {
      // clicking a cell that is already selected deselects it
      drag.current = { active: true, seen: new Set([cls]), tap: false };
      p.onSelect(p.selected.filter((c) => c !== cls), 'replace');
      return;
    }
    drag.current = { active: true, seen: new Set([cls]), tap: how === 'replace' };
    p.onSelect([cls], how);
    p.onPaint?.(cls, true);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current.active) return;
    const cls = cellFromPoint(e.clientX, e.clientY);
    if (cls === null || drag.current.seen.has(cls)) return;
    drag.current.seen.add(cls);
    p.onSelect([cls], 'add');
    p.onPaint?.(cls, false);
  };
  const end = () => { drag.current.active = false; };
  const up = () => {
    const d = drag.current;
    if (d.active && d.tap && d.seen.size === 1 && popupOn) setOpen([...d.seen][0]);
    end();
  };

  return (
    <div>
      <div className="matrix" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={up} onPointerLeave={end} onPointerCancel={end} role="grid" aria-label={p.label ?? 'Range matrix'}>
        {cells.map((c) => {
          const imp = c.possible === 0;
          const hidden = p.filterMatch && p.hideFiltered && c.matched === 0;
          const cls = `cell ${imp ? 'impossible' : ''} ${hidden ? 'hidden-f' : ''} ${(p.filterMatch && c.matched > 0) || (c.hl && p.hlMarks !== false) ? 'matched' : ''} ${p.comboColor && !c.hl && p.hlMarks !== false ? 'hl-off' : ''} ${c.hl ? 'colored' : ''} ${selSet.has(c.cls) ? 'sel' : ''} ${classKind(c.cls) === 'pair' ? 'pair' : ''}`;
          return (
            <div key={c.cls} className={cls} data-cls={c.cls} data-avail={c.avail} title={`${c.name}: ${c.avail} of ${c.ids.length} combos available (in range and not blocked; ${c.ids.length - c.possible} blocked by known cards) · avg weight ${(c.avg * 100).toFixed(1)}%${c.eq !== null ? ` · avg equity ${(c.eq * 100).toFixed(1)}%` : ''}`}>
              <span className="lbl">{c.name}</span>
              {p.mode === 'equity' && c.eq !== null ? <span className="w eqv">{Math.round(c.eq * 100)}%</span> : (
                <>
                  {(cellLabel === 'combos' || cellLabel === 'both') && <span className={`cnt ${cellLabel === 'both' ? 'left' : ''} ${c.avail === 0 ? 'zero' : ''}`}>{c.avail}/{c.ids.length}</span>}
                  {(cellLabel === 'weight' || cellLabel === 'both') && !imp && c.avg > 0 && <span className="w">{Math.round(c.avg * 100)}</span>}
                </>
              )}
              {!imp && <CellFill {...p} ids={c.ids} />}
            </div>
          );
        })}
      </div>
      {open !== null && (
        <ComboPopup {...p} cls={open} onNav={(c) => { setOpen(c); p.onSelect([c], 'replace'); }} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

const pctTxt = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;

/** Pop-up listing every suit combination of one matrix cell (like the flop drill's cell pop-up). */
export function ComboPopup(p: MatrixProps & { cls: number; onNav: (cls: number) => void; onClose: () => void }) {
  const { cls, weights, mask, baseMask, assignments, equity, actionFactor, filterMatch } = p;
  const ids = CLASS_COMBOS[cls];
  const kind = classKind(cls);
  const [pick, setPick] = useState<number | null>(null);
  useEffect(() => setPick(null), [cls]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -13 : e.key === 'ArrowDown' ? 13 : 0;
      if (!step) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      p.onNav((cls + step + NUM_CLASSES) % NUM_CLASSES);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });
  let possible = 0, wsum = 0;
  const byBucket: Record<string, number> = {};
  for (const id of ids) {
    if (mask && !mask[id]) continue;
    possible++;
    wsum += weights[id];
    const a = assignments?.[id];
    if (a) byBucket[a.bucket] = (byBucket[a.bucket] ?? 0) + weights[id];
  }
  const board = p.board ?? [];
  const drill = useMemo(() => (board.length >= 3 ? new Map(ids.map((id) => [id, drillBucket(id, board)])) : null), [cls, board.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  /** breakdown key: CPFS by tier, Thick value by type, the others by sub-bucket (as in the drill) */
  const byLeaf = new Map<string, { w: number; parent: number; name: string; color: string; note: string; order: number }>();
  if (drill) for (const id of ids) {
    const d = drill.get(id);
    if (!d || (mask && !mask[id]) || !(weights[id] > 0)) continue;
    const sub = d.tier ? `${CPFS_TIERS[d.tier.t]} (${CPFS_TIER_NOTES[d.tier.t]})` : d.thick !== undefined ? THICK_TYPES[d.thick] : DRILL_LEAVES[d.leaf];
    const key = `${d.parent}:${sub}`;
    const cur = byLeaf.get(key) ?? { w: 0, parent: d.parent, name: sub, color: hlColor(d.tier ? `t:${d.tier.t}` : d.thick !== undefined ? `k:${d.thick}` : `l:${d.leaf}`), note: DRILL_LEAF_NOTES[d.leaf], order: d.leaf * 10 + (d.tier?.t ?? d.thick ?? 0) };
    cur.w += weights[id];
    byLeaf.set(key, cur);
  }
  const histAvg = (w: Float64Array) => { let n = 0, t = 0; for (const id of ids) { if (mask && !mask[id]) continue; n++; t += w[id]; } return n ? t / n : 0; };
  const blockedWhy = (id: number) => {
    if (!mask || mask[id]) return null;
    if (baseMask && baseMask[id]) return 'blocked by hero cards';
    return 'blocked (board / dead card)';
  };
  const kindTxt = kind === 'pair' ? 'pocket pair · 6 combos' : kind === 'suited' ? 'suited · 4 combos' : 'offsuit · 12 combos';
  return (
    <Modal title={`${CLASS_NAMES[cls]} combos`} onClose={p.onClose}>
      <div className="col">
        <div className="combo-pop-head">
          <button onClick={() => p.onNav((cls + NUM_CLASSES - 1) % NUM_CLASSES)} aria-label="Previous cell" title="Previous cell (←)">←</button>
          <span className="cls">{CLASS_NAMES[cls]}</span>
          <button onClick={() => p.onNav((cls + 1) % NUM_CLASSES)} aria-label="Next cell" title="Next cell (→)">→</button>
          {p.board && p.board.length > 0 && (
            <span className="row" style={{ gap: 3 }} aria-label="Board">
              <span className="muted small">on</span>
              {p.board.map((c) => <PlayingCard key={c} card={c} size="sm" />)}
            </span>
          )}
          <span className="muted small">{kindTxt}</span>
          <span className="spacer" />
          <span className="stat"><b>{possible}/{ids.length}</b><span>possible</span></span>
          <span className="stat"><b>{wsum.toFixed(2)}</b><span>weighted</span></span>
          <span className="stat"><b>{possible ? pctTxt(wsum / possible) : '—'}</b><span>avg weight</span></span>
        </div>
        {assignments && wsum > 0 && (
          <div className="col" style={{ gap: 2 }}>
            <div className="bucketbar">{BUCKETS.map((b) => (byBucket[b] ? <div key={b} className={`bg-${b}`} style={{ width: `${(byBucket[b] / wsum) * 100}%` }} title={`${BUCKET_LABELS[b]} ${pctTxt(byBucket[b] / wsum)}`} /> : null))}</div>
            <div className="legend">{BUCKETS.filter((b) => byBucket[b]).map((b) => <span key={b}><i className={`bg-${b}`} />{BUCKET_LABELS[b]} {pctTxt(byBucket[b] / wsum)}</span>)}</div>
          </div>
        )}
        {drill && byLeaf.size > 0 && (
          <div className="col" style={{ gap: 2 }}>
            <span className="small"><b>Flop Drill sub-buckets</b> <span className="muted">(weighted combos in this cell)</span></span>
            <div className="legend">{[...byLeaf.entries()].sort((a, b) => a[1].order - b[1].order).map(([k, v]) => <span key={k} title={v.note}><i style={{ background: v.color }} />{DRILL_PARENTS[v.parent]} · {v.name} <b>{v.w.toFixed(2)}</b></span>)}</div>
          </div>
        )}
        <div className="combo-grid">
          {ids.map((id) => {
            const why = blockedWhy(id);
            const a = assignments?.[id];
            const w = why ? 0 : weights[id];
            const eq = equity?.[id];
            const hidden = filterMatch && !filterMatch[id];
            return (
              <div key={id} className={`combo-tile ${why ? 'dead' : ''} ${pick === id ? 'selected' : ''}`} style={hidden ? { opacity: 0.6 } : undefined}
                onClick={() => { if (!why) { setPick(id); p.onInspectCombo?.(id); } }} data-combo={comboToPretty(id)}>
                <div className="row" style={{ gap: 4 }}>
                  <span className="cards">{comboCards(id).map((c) => <PlayingCard key={c} card={c} size="sm" />)}</span>
                  <span className="spacer" />
                  <b className="mono">{why ? '—' : pctTxt(w)}</b>
                </div>
                <div className="wbar"><div style={{ width: `${w * 100}%` }} /></div>
                {why ? <span className="small muted">{why}</span> : (
                  <>
                    {(() => {
                      const d = drill?.get(id);
                      if (!d) return null;
                      const extra = d.tier ? ` · ${CPFS_TIERS[d.tier.t]}` : d.thick !== undefined ? ` · ${THICK_TYPES[d.thick]}` : '';
                      return (
                        <span className="drill-sub" title={`${d.rule}. ${DRILL_LEAF_NOTES[d.leaf]}${d.tier ? ` ${CPFS_TIERS[d.tier.t]}: beaten by ${d.tier.better} of ${d.tier.pool} possible hands (${(100 * d.tier.better / (d.tier.pool || 1)).toFixed(1)}%; ${CPFS_TIER_NOTES[d.tier.t]}).` : ''}`}>
                          <span className={`bk bg-${PARENT_BG[d.parent]}`}>{DRILL_PARENTS[d.parent]}{extra}</span>
                          {extra && <span className="small"><i className="sw" style={{ background: hlColor(d.tier ? `t:${d.tier.t}` : `k:${d.thick}`) }} />{extra.slice(3)}</span>}
                          {d.leaf > 1 && <span className="small"><i className="sw" style={{ background: hlColor(`l:${d.leaf}`) }} />{DRILL_LEAVES[d.leaf]}</span>}
                        </span>
                      );
                    })()}
                    {a && <span className="small muted" title={a.reason}>Engine bucket: {BUCKET_LABELS[a.bucket]}</span>}
                    {a && <span className="small">{a.info.label}{a.info.draws.length ? <span className="muted"> + {a.info.draws.map((d) => tagLabel(d)).join(', ')}</span> : null}</span>}
                    {eq !== undefined && !Number.isNaN(eq) && <span className="small muted">equity {pctTxt(eq, 1)}</span>}
                    {actionFactor && <span className="small muted">P(last action) {pctTxt(actionFactor[id])}</span>}
                    {p.preflopWeights && board.length > 0 && <span className="small muted">preflop range {pctTxt(p.preflopWeights[id])}</span>}
                    {hidden && <span className="small muted">hidden by filter</span>}
                  </>
                )}
              </div>
            );
          })}
        </div>
        {p.history && p.history.length > 0 && (
          <div className="col" style={{ gap: 2 }}>
            <span className="small"><b>Range history of {CLASS_NAMES[cls]}</b> <span className="muted">— click an action to see the range at that point (preflop included)</span></span>
            <div className="hist">
              {p.history.map((h) => {
                const avg = histAvg(h.weights);
                return (
                  <button key={h.idx} className={`hist-row ${h.idx === p.historyIdx ? 'cur' : ''}`} onClick={() => p.onJump?.(h.idx)} title={h.label}>
                    <span className="badge">{h.street}</span>
                    <span className="lbl">{h.label}</span>
                    <span className="bar"><i style={{ width: `${avg * 100}%` }} /></span>
                    <b className="mono">{pctTxt(avg)}</b>
                    <span className="combos mono">{ids.map((id) => (mask && !mask[id] ? '·' : Math.round(h.weights[id] * 100))).join(' ')}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {p.onChart && (
          <div className="row">
            <button className="small" onClick={() => { const c = cls; p.onClose(); p.onChart!(c); }}>Mark {CLASS_NAMES[cls]} in a preflop chart…</button>
            <span className="small muted">set this hand's action (raise, call, 3-bet, squeeze…) for any seat, suit by suit</span>
          </div>
        )}
        <div className="small muted">Flop Drill sub-buckets use the drill's rules for any two cards on this board; the engine bucket is RangeLab's own grading against the opponent's range. Weight = how much of each combo is still in the range (100% = fully in). ←/→ step through the cells, ↑/↓ move a row, Esc closes.{p.onInspectCombo ? ' Click a combo to open it in the Inspector.' : ''} The pop-up can be switched off in Settings.</div>
      </div>
    </Modal>
  );
}

function CellFill(p: MatrixProps & { ids: number[] }) {
  const { ids, mask, weights, mode } = p;
  if (p.comboColor) {
    return (
      <div className="segs">
        {ids.map((id) => {
          const possible = !mask || mask[id];
          const col = possible ? p.comboColor![id] : null;
          return <i key={id} style={{ height: `${(possible ? Math.max(col ? 0.12 : 0, weights[id]) : 0) * 100}%`, background: col ?? 'var(--fill)', opacity: col ? 0.95 : 0.12 }} />;
        })}
      </div>
    );
  }
  if (mode === 'bucket' && p.assignments) {
    const by: Record<string, number> = {};
    let n = 0;
    for (const id of ids) {
      if (mask && !mask[id]) continue;
      n++;
      const a = p.assignments[id];
      if (a) by[a.bucket] = (by[a.bucket] ?? 0) + weights[id];
    }
    return (
      <div className="stack">
        {BUCKETS.map((b) => (by[b] ? <div key={b} className={`bg-${b}`} style={{ height: `${(by[b] / Math.max(1, n)) * 100}%` }} /> : null))}
      </div>
    );
  }
  return (
    <div className="segs">
      {ids.map((id) => {
        const possible = !mask || mask[id];
        const w = weights[id];
        let bg = 'var(--fill)';
        let h = possible ? w : 0;
        const dim = p.filterMatch && !p.filterMatch[id];
        if (mode === 'action' && p.actionFactor) bg = heat(p.actionFactor[id]);
        if (mode === 'equity' && p.equity) {
          const e = p.equity[id];
          bg = Number.isNaN(e) ? 'var(--muted)' : heat(e);
        }
        if (mode === 'blockers') {
          const heroBlocked = p.baseMask && p.baseMask[id] && !possible;
          if (heroBlocked) { bg = 'repeating-linear-gradient(45deg, var(--danger) 0 2px, transparent 2px 4px)'; h = 1; }
          else if (!possible) { bg = 'repeating-linear-gradient(45deg, var(--muted) 0 1.5px, transparent 1.5px 4px)'; h = 1; }
        }
        return <i key={id} style={{ height: `${h * 100}%`, background: bg, opacity: dim ? 0.25 : 0.85 }} />;
      })}
    </div>
  );
}

export function MatrixLegend({ mode }: { mode: ColorMode }) {
  if (mode === 'bucket') return <div className="legend">{BUCKETS.map((b) => <span key={b}><i className={`bg-${b}`} />{b.toUpperCase()}</span>)}</div>;
  if (mode === 'action' || mode === 'equity')
    return <div className="legend"><span><i style={{ background: heat(0) }} />0%</span><span><i style={{ background: heat(0.5) }} />50%</span><span><i style={{ background: heat(1) }} />100%</span><span>{mode === 'action' ? 'P(last action | combo); bar height = weight' : 'combo equity; bar height = weight'}</span></div>;
  if (mode === 'blockers') return <div className="legend"><span><i style={{ background: 'var(--danger)' }} />blocked by hero</span><span><i style={{ background: 'var(--cell-imp)' }} />board / dead</span><span><i style={{ background: 'var(--fill)' }} />weight</span></div>;
  return <div className="legend"><span>Each cell shows one bar per suit combination; bar height = that combo's weight. Number = combos available / total (or average weight %, see the Cells menu).</span></div>;
}
