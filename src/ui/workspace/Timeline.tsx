import { useState } from 'react';
import { uiConfirm, uiPrompt } from '../dialogs';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { HandEvent, activeEvents } from '../../engine/session';
import { ActionType } from '../../engine/game';
import { cardsToPretty } from '../../engine/cards';
import { CardPicker } from '../common';
import { uid } from '../../engine/factory';

export function Timeline() {
  const app = useApp();
  const ws = useWS();
  const { snaps, idx, session, rep } = ws;
  const events = activeEvents(session);
  const [editing, setEditing] = useState<string | null>(null);
  const line = session.lines.find((l) => l.id === session.activeLine)!;
  const branch = async () => {
    const name = await uiPrompt('Name for the new line (branch from the current step):', `Alt line ${session.lines.length}`);
    if (!name) return;
    const at = ws.snap.index + 1;
    const id = uid();
    app.updateSession((x) => {
      const cur = x.lines.find((l) => l.id === x.activeLine)!;
      x.lines.push({ id, name, events: structuredClone(cur.events.slice(0, at)) });
      x.activeLine = id;
      return x;
    });
    app.set({ cursor: null });
  };
  /** Back to the starting point: all actions and board cards of this line are cleared (one undo step). */
  const resetHand = async () => {
    const seats = Object.keys(session.startingRanges);
    if (!(await uiConfirm(`Clear every action and board card of "${line.name}" and go back to the start of the hand (blinds posted)? Seats, stacks, profiles, hero cards and dead cards stay. Ctrl+Z (undo) brings the hand back.`, { title: 'Reset hand', ok: 'Reset hand', danger: true }))) return;
    const ranges = seats.length > 0 && (await uiConfirm(`You also set starting ranges for ${seats.join(', ')}. Reset those to all hands too?`, { title: 'Starting ranges', ok: 'Reset ranges too', cancel: 'Keep my ranges' }));
    app.updateSession((x) => {
      x.lines = x.lines.map((l) => (l.id === x.activeLine ? { ...l, events: [] } : l));
      if (ranges) x.startingRanges = {};
      return x;
    });
    app.set({ cursor: null, selectedEvent: null, selClasses: [], selCombo: null, filter: null, highlight: null });
    ws.setEquity(null);
  };
  return (
    <div className="col">
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>Hand timeline</h3>
        <button className="small" onClick={() => app.set({ cursor: 0 })} title="First (Home)">⏮</button>
        <button className="small" onClick={() => app.set({ cursor: Math.max(0, idx - 1) })} title="Step back (←)">◀</button>
        <button className="small" onClick={() => app.set({ cursor: idx + 1 >= snaps.length ? null : idx + 1 })} title="Step forward (→)">▶</button>
        <button className="small" onClick={() => app.set({ cursor: null })} title="Latest (End)">⏭</button>
      </div>
      <div className="row">
        <select value={session.activeLine} onChange={(e) => { app.updateSession((x) => ({ ...x, activeLine: e.target.value })); app.set({ cursor: null }); }} aria-label="Betting line">
          {session.lines.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.events.length})</option>)}
        </select>
        <button className="small" onClick={branch} title="Copy events up to the current step into a new alternative line">Branch here</button>
        <button className="small" onClick={() => void resetHand()} disabled={events.length === 0 && Object.keys(session.startingRanges).length === 0} title="Clear all actions and board cards and go back to the start of the hand (undo with Ctrl+Z)">↺ Reset hand</button>
        <button className="small" onClick={async () => { const n = await uiPrompt('Rename line', line.name); if (n) app.updateSession((x) => { x.lines.find((l) => l.id === x.activeLine)!.name = n; return x; }); }}>Rename</button>
        {session.lines.length > 1 && <button className="small danger" onClick={async () => { if (await uiConfirm(`Delete line "${line.name}"?`, { ok: 'Delete', danger: true })) app.updateSession((x) => { x.lines = x.lines.filter((l) => l.id !== x.activeLine); x.activeLine = x.lines[0].id; return x; }); }}>Delete line</button>}
      </div>
      <div className="scroll" style={{ maxHeight: 420 }}>
        {snaps.map((s, k) => {
          const ev = s.event;
          return (
            <div key={k}>
              <div className={`timeline-item ${k === idx ? 'cur' : ''} ${k > idx ? 'after' : ''}`} onClick={() => app.set({ cursor: k === snaps.length - 1 ? null : k, selectedEvent: ev?.id ?? null })}>
                <span className="muted mono" style={{ width: 22 }}>{k}</span>
                <span className="grow">{s.label}</span>
                {ev && ev.kind === 'action' && ev.model && <span className="badge user" title="Custom action model">model</span>}
                {ev && ev.kind === 'action' && ev.preflopNotation && <span className="badge user">override</span>}
                {ev && <button className="small" onClick={(e) => { e.stopPropagation(); setEditing(editing === ev.id ? null : ev.id); }} aria-label="Edit event">✎</button>}
                {ev && <button className="small" onClick={async (e) => { e.stopPropagation(); if (await uiConfirm('Remove this event? Later events are recalculated (and may become invalid).', { ok: 'Remove', danger: true })) ws.removeEvent(ev.id); }} aria-label="Remove event">✕</button>}
              </div>
              {ev && editing === ev.id && <EventEditor ev={ev} onDone={() => setEditing(null)} />}
            </div>
          );
        })}
        {rep.error && rep.error.index >= 0 && events.slice(rep.error.index).map((ev, k) => (
          <div key={ev.id} className={`timeline-item ${k === 0 ? 'error' : 'after'}`}>
            <span className="muted mono" style={{ width: 22 }}>!</span>
            <span className="grow">{describeEvent(ev)} {k === 0 && <span className="err">— {rep.error!.message}</span>}</span>
            <button className="small" onClick={() => setEditing(editing === ev.id ? null : ev.id)}>✎</button>
            <button className="small" onClick={() => ws.removeEvent(ev.id)}>✕</button>
            {editing === ev.id && <EventEditor ev={ev} onDone={() => setEditing(null)} />}
          </div>
        ))}
      </div>
      <div className="muted small">The recorded events are the source of truth: editing, inserting or removing any event recalculates every later range. ←/→ step, Ctrl+Z/Ctrl+Shift+Z undo/redo.</div>
    </div>
  );
}

export function describeEvent(ev: HandEvent): string {
  if (ev.kind === 'board') return `Board ${cardsToPretty(ev.cards)}`;
  if (ev.kind === 'action') return `${ev.position} ${ev.type}${ev.amount ? ` ${ev.amount}` : ''}`;
  return `${ev.position} ${ev.kind === 'rangeEdit' ? 'range edit' : 'set range'}: ${ev.reason}`;
}

function EventEditor({ ev, onDone }: { ev: HandEvent; onDone: () => void }) {
  const ws = useWS();
  const [type, setType] = useState<ActionType>(ev.kind === 'action' ? ev.type : 'check');
  const [amount, setAmount] = useState(ev.kind === 'action' && ev.amount ? String(ev.amount) : '');
  const [pick, setPick] = useState(false);
  const [note, setNote] = useState(ev.note ?? '');
  const used = [...ws.session.deadCards, ...(ws.session.mode === 'actual' ? ws.session.heroCards : []), ...ws.snaps[ws.snaps.length - 1].board].filter((c) => !(ev.kind === 'board' && ev.cards.includes(c)));
  return (
    <div className="panel col" style={{ margin: '4px 0 8px 24px' }}>
      {ev.kind === 'action' && (
        <div className="row">
          <select value={type} onChange={(e) => setType(e.target.value as ActionType)}>
            {(['fold', 'check', 'call', 'bet', 'raise', 'allin'] as ActionType[]).map((t) => <option key={t}>{t}</option>)}
          </select>
          {(type === 'bet' || type === 'raise') && <input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="amount (to)" />}
        </div>
      )}
      {ev.kind === 'board' && <button onClick={() => setPick(true)}>Change cards ({cardsToPretty(ev.cards)})</button>}
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for this event" />
      <div className="row">
        <button className="primary small" onClick={() => {
          const next: HandEvent = ev.kind === 'action'
            ? { ...ev, type, amount: type === 'bet' || type === 'raise' ? Number(amount) : undefined, note, model: ev.model && (type === ev.type) ? ev.model : null }
            : { ...ev, note };
          ws.replaceEvent(ev.id, next);
          onDone();
        }}>Save</button>
        <button className="small" onClick={onDone}>Cancel</button>
        {ev.kind === 'action' && ev.model && <span className="muted small">Changing the action type discards its custom model.</span>}
      </div>
      {pick && ev.kind === 'board' && (
        <CardPicker count={ev.cards.length} title="Change board cards" used={used} random={ev.cards.length === 3 ? 'flop' : 'cards'} flopMode={useApp.getState().settings.flopDrawMode} onClose={() => setPick(false)}
          onDone={(cs) => { setPick(false); ws.replaceEvent(ev.id, { ...ev, cards: cs }); onDone(); }} />
      )}
    </div>
  );
}
