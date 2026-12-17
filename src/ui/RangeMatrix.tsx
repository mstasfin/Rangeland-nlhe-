import { useEffect, useMemo, useRef, useState } from 'react';
import { CLASS_COMBOS, CLASS_NAMES, NUM_CLASSES, classKind, comboCards, comboToPretty } from '../engine/combos';
import { BucketAssignment, BUCKETS, BUCKET_LABELS, tagLabel } from '../engine/buckets';
import { useApp, type ColorMode } from '../store/app';
import { Modal, PlayingCard } from './common';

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
}

const heat = (x: number) => {
  // 0 -> red, 0.5 -> amber, 1 -> green (hue interpolation)
  const h = Math.max(0, Math.min(1, x)) * 130;
  return `hsl(${h}, 70%, 42%)`;
};

export function RangeMatrix(p: MatrixProps) {
  const drag = useRef<{ active: boolean; seen: Set<number>; tap: boolean }>({ active: false, seen: new Set(), tap: false });
  const popupSetting = useApp((a) => a.settings.comboPopup);
  const popupOn = (p.popup ?? popupSetting) && !p.onPaint;
  const [open, setOpen] = useState<number | null>(null);
  const cells = useMemo(() => {
    return CLASS_NAMES.map((name, cls) => {
      const ids = CLASS_COMBOS[cls];
      let possible = 0, sum = 0, matched = 0;
      for (const id of ids) {
        if (p.mask && !p.mask[id]) continue;
        possible++;
        sum += p.weights[id];
        if (p.filterMatch?.[id]) matched++;
      }
      return { cls, name, ids, possible, avg: possible ? sum / possible : 0, matched };
    });
  }, [p.weights, p.mask, p.filterMatch]);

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
          const cls = `cell ${imp ? 'impossible' : ''} ${hidden ? 'hidden-f' : ''} ${p.filterMatch && c.matched > 0 ? 'matched' : ''} ${selSet.has(c.cls) ? 'sel' : ''} ${classKind(c.cls) === 'pair' ? 'pair' : ''}`;
          return (
            <div key={c.cls} className={cls} data-cls={c.cls} title={`${c.name}: ${c.possible}/${c.ids.length} combos possible, avg weight ${(c.avg * 100).toFixed(1)}%`}>
              <span className="lbl">{c.name}</span>
              {!imp && c.avg > 0 && <span className="w">{Math.round(c.avg * 100)}</span>}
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
                    {a && <span className={`bk bg-${a.bucket}`} title={a.reason}>{BUCKET_LABELS[a.bucket]}</span>}
                    {a && <span className="small">{a.info.label}{a.info.draws.length ? <span className="muted"> + {a.info.draws.map((d) => tagLabel(d)).join(', ')}</span> : null}</span>}
                    {eq !== undefined && !Number.isNaN(eq) && <span className="small muted">equity {pctTxt(eq, 1)}</span>}
                    {actionFactor && <span className="small muted">P(last action) {pctTxt(actionFactor[id])}</span>}
                    {hidden && <span className="small muted">hidden by filter</span>}
                  </>
                )}
              </div>
            );
          })}
        </div>
        <div className="small muted">Weight = how much of each combo is still in the range (100% = fully in). ←/→ step through the cells, ↑/↓ move a row, Esc closes.{p.onInspectCombo ? ' Click a combo to open it in the Inspector.' : ''} The pop-up can be switched off in Settings.</div>
      </div>
    </Modal>
  );
}

function CellFill(p: MatrixProps & { ids: number[] }) {
  const { ids, mask, weights, mode } = p;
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
          else if (!possible) { bg = 'var(--cell-imp)'; h = 1; }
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
  return <div className="legend"><span>Each cell shows one bar per suit combination; bar height = that combo's weight. Number = average weight %.</span></div>;
}
