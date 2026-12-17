import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../store/app';
import { replay, maskFor, bucketsAt, activeEvents, HandEvent, ReplayOptions, nextDecision } from '../../engine/session';
import { possibleMask, rangeStats } from '../../engine/range';
import { evaluateFilter } from '../../engine/filters';
import { WS, WSCtx, EquityOverlay } from './context';
import { SetupPanel } from './SetupPanel';
import { Timeline } from './Timeline';
import { BoardAndActions } from './BoardAndActions';
import { MatrixPanel } from './MatrixPanel';
import { Inspector } from './Inspector';
import { ToolsPanel } from './ToolsPanel';
import { Evolution } from './Evolution';

const MTABS = [
  ['board', 'Board & actions'], ['matrix', 'Matrix'], ['inspect', 'Inspector'], ['tools', 'Tools'], ['timeline', 'Timeline'], ['setup', 'Setup'],
] as const;

export function Workspace() {
  const app = useApp();
  const session = app.session!;
  const [equity, setEquity] = useState<EquityOverlay | null>(null);
  const [mtab, setMtab] = useState<string>('board');
  const profiles = useMemo(() => Object.fromEntries(app.profiles.map((p) => [p.id, p])), [app.profiles]);
  const opts: ReplayOptions = useMemo(() => ({ profiles, thresholds: app.settings.thresholds, floor: app.settings.floor, preflopFloor: app.settings.preflopFloor }), [profiles, app.settings]);
  const rep = useMemo(() => replay(session, opts), [session, opts]);
  const snaps = rep.snapshots;
  const idx = app.cursor === null ? snaps.length - 1 : Math.max(0, Math.min(app.cursor, snaps.length - 1));
  const snap = snaps[idx];
  const tracked = snap ? Object.keys(snap.ranges) : [];
  /** who acts next at this step (null when a card is due or the hand is over) */
  const toAct = useMemo(() => { try { return snap ? nextDecision(snap).legal?.position ?? null : null; } catch { return null; } }, [snap]);
  // follow the action: when the step changes (an action is added, undone or the cursor moves), show the player to act
  const stepKey = `${idx}|${activeEvents(session).map((e) => e.id).join(',')}`;
  useEffect(() => {
    if (!app.settings.followAction || !toAct || !tracked.includes(toAct) || snap?.folded[toAct]) return;
    if (app.viewPos !== toAct) app.set({ viewPos: toAct, selCombo: null });
  }, [stepKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const pos = app.viewPos && tracked.includes(app.viewPos) ? app.viewPos : tracked.find((p) => !session.seats.find((s) => s.position === p)?.isHero) ?? tracked[0];

  const weights = snap && pos ? snap.ranges[pos] : new Float64Array(1326);
  const mask = useMemo(() => (snap && pos ? maskFor(session, snap.board, pos) : possibleMask([])), [session, snap, pos]);
  const baseMask = useMemo(() => possibleMask(snap ? [...snap.board, ...session.deadCards] : []), [snap, session.deadCards]);
  const assignments = useMemo(() => (snap && pos ? bucketsAt(session, snap, pos, opts) : null), [session, snap, pos, opts]);
  const actionFactor = useMemo(() => {
    if (!pos) return null;
    for (let k = idx; k >= 1; k--) { const ch = snaps[k].changes.find((c) => c.position === pos); if (ch) return ch.factor; }
    return null;
  }, [snaps, idx, pos]);
  const filterMatch = useMemo(() => {
    if (!app.filter) return null;
    try {
      const prevSnap = snaps.slice(0, idx).reverse().find((s) => s.board.length === (snap?.board.length ?? 0) - 1 && s.board.length >= 3);
      const prevAssign = prevSnap && pos ? bucketsAt(session, prevSnap, pos, opts) : null;
      return evaluateFilter(app.filter, { weights, mask, assignments, prevAssignments: prevAssign, equity: equity?.key === `${idx}:${pos}` ? equity.values : null, lastActionFactor: actionFactor });
    } catch { return null; }
  }, [app.filter, weights, mask, assignments, equity, idx, pos, actionFactor, snaps, snap, session, opts]);

  const events = activeEvents(session);
  const insertEvents = (evs: HandEvent[]) => {
    if (!evs.length) return;
    const at = snap ? snap.index + 1 : events.length;
    const next = [...events.slice(0, at), ...evs, ...events.slice(at)];
    app.setEvents(next);
    app.set({ cursor: at < events.length ? at + evs.length : null });
  };
  const insertEvent = (ev: HandEvent) => insertEvents([ev]);
  const replaceEvent = (id: string, ev: HandEvent) => app.setEvents(events.map((e) => (e.id === id ? ev : e)));
  /** Give existing board events new cards (later actions are kept) and move the cursor to the last one changed. */
  const replaceBoards = (updates: { id: string; cards: number[] }[]) => {
    if (!updates.length) return;
    const by = new Map(updates.map((u) => [u.id, u.cards]));
    app.setEvents(events.map((e) => (e.kind === 'board' && by.has(e.id) ? { ...e, cards: by.get(e.id)! } : e)));
    const last = Math.max(...updates.map((u) => events.findIndex((e) => e.id === u.id)));
    app.set({ cursor: last + 1 });
  };
  const removeEvent = (id: string) => { app.setEvents(events.filter((e) => e.id !== id)); app.set({ cursor: null, selectedEvent: null }); };
  const truncateFrom = (i: number) => { app.setEvents(events.slice(0, i)); app.set({ cursor: null }); };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (document.querySelector('.modal-back')) return;
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) app.redo(); else app.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'y') { e.preventDefault(); app.redo(); return; }
      if (k === 'ArrowLeft') app.set({ cursor: Math.max(0, idx - 1) });
      else if (k === 'ArrowRight') app.set({ cursor: idx + 1 >= snaps.length ? null : idx + 1 });
      else if (k === 'Home') app.set({ cursor: 0 });
      else if (k === 'End') app.set({ cursor: null });
      else if (k === 'Escape') app.set({ selClasses: [], selCombo: null });
      else if (['1', '2', '3', '4', '5'].includes(k)) app.set({ colorMode: (['weight', 'bucket', 'action', 'equity', 'blockers'] as const)[Number(k) - 1] });
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [idx, snaps.length, app]);

  if (!snap) {
    return (
      <div className="panel">
        <h2>Hand cannot be replayed</h2>
        <div className="notice error">{rep.error?.message}</div>
        <SetupPanel />
      </div>
    );
  }
  const ctx: WSCtx = {
    session, rep, snaps, idx, snap, atEnd: idx === snaps.length - 1, pos, weights, mask, baseMask, assignments, actionFactor,
    toAct, filterMatch, equity: equity && equity.key === `${idx}:${pos}` ? equity : null, setEquity, profiles, opts,
    insertEvent, insertEvents, replaceEvent, replaceBoards, removeEvent, truncateFrom,
  };
  const st = rangeStats(weights, mask);
  return (
    <WS.Provider value={ctx}>
      <div className="row" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>{session.name}</h2>
        {session.isDemo && <span className="badge ill">DEMO data</span>}
        <span className="badge">{session.mode === 'actual' ? 'Mode A · actual hand' : 'Mode B · range vs range'}</span>
        <span className="spacer" />
        <span className="muted small mono">{pos}: {st.rawCombos} raw · {st.weightedCombos.toFixed(1)} weighted · {(st.percentOfAllHands * 100).toFixed(1)}% of hands</span>
        <button onClick={app.undo} disabled={!app.past.length} title="Undo (Ctrl+Z)">↶ Undo</button>
        <button onClick={app.redo} disabled={!app.future.length} title="Redo (Ctrl+Shift+Z)">↷ Redo</button>
      </div>
      {rep.error && (
        <div className="notice error" style={{ marginBottom: 8 }}>
          Event #{rep.error.index + 1} cannot be applied: {rep.error.message}. Later states are not shown.{' '}
          {rep.error.index >= 0 && <button className="small" onClick={() => truncateFrom(rep.error!.index)}>Remove event #{rep.error.index + 1} and everything after</button>}
        </div>
      )}
      <div className="ws" data-mtab={mtab}>
        <div className="tabs ws-mobile-tabs">
          {MTABS.map(([k, l]) => <button key={k} className={mtab === k ? 'active' : ''} onClick={() => setMtab(k)}>{l}</button>)}
        </div>
        <div className="ws-left">
          <div className="panel" data-mpanel="setup"><SetupPanel /></div>
          <div className="panel" data-mpanel="timeline"><Timeline /></div>
        </div>
        <div className="ws-center">
          <div className="panel" data-mpanel="board"><BoardAndActions /></div>
          <div className="panel" data-mpanel="matrix"><MatrixPanel /></div>
        </div>
        <div className="ws-right">
          <div className="panel" data-mpanel="tools"><ToolsPanel /></div>
        </div>
        <div className="ws-bottom">
          <div className="panel" data-mpanel="timeline"><Evolution /></div>
          <div className="panel" data-mpanel="inspect matrix"><Inspector /></div>
        </div>
      </div>
    </WS.Provider>
  );
}
