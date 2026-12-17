import { useMemo, useRef } from 'react';
import { CLASS_COMBOS, CLASS_NAMES, classKind } from '../engine/combos';
import { BucketAssignment, BUCKETS } from '../engine/buckets';
import type { ColorMode } from '../store/app';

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
  onPaint?: (cls: number) => void;
  multi?: boolean;
  label?: string;
}

const heat = (x: number) => {
  // 0 -> red, 0.5 -> amber, 1 -> green (hue interpolation)
  const h = Math.max(0, Math.min(1, x)) * 130;
  return `hsl(${h}, 70%, 42%)`;
};

export function RangeMatrix(p: MatrixProps) {
  const drag = useRef<{ active: boolean; seen: Set<number> }>({ active: false, seen: new Set() });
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
    drag.current = { active: true, seen: new Set([cls]) };
    const how = e.shiftKey || e.metaKey || e.ctrlKey || p.multi ? 'toggle' : 'replace';
    p.onSelect([cls], how);
    p.onPaint?.(cls);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current.active) return;
    const cls = cellFromPoint(e.clientX, e.clientY);
    if (cls === null || drag.current.seen.has(cls)) return;
    drag.current.seen.add(cls);
    p.onSelect([cls], 'add');
    p.onPaint?.(cls);
  };
  const end = () => { drag.current.active = false; };

  return (
    <div>
      <div className="matrix" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={end} onPointerLeave={end} onPointerCancel={end} role="grid" aria-label={p.label ?? 'Range matrix'}>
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
    </div>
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
