import { ReactNode, useEffect, useState } from 'react';
import { Card, RANK_CHARS, SUIT_SYMBOLS, rankOf, suitOf, parseCards, cardToString } from '../engine/cards';
import { uiExport } from './dialogs';
import { drawFlop, drawNextCard, drawBoardTo, randomCards, FlopDrawMode } from '../engine/flops';
import { Bucket, BUCKETS, BUCKET_LABELS, BUCKET_LONG } from '../engine/buckets';

export const pct = (x: number, d = 1) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : '—');
export const num = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—');
export const money = (x: number, cur = '$') => `${x < 0 ? '−' : ''}${cur}${Math.abs(x) % 1 === 0 ? Math.abs(x) : Math.abs(x).toFixed(2)}`;

export function PlayingCard({ card, size, onClick, title }: { card: Card | null; size?: 'sm' | 'big'; onClick?: () => void; title?: string }) {
  if (card === null) return <span className={`pcard empty ${size ?? ''}`} onClick={onClick} title={title ?? 'Add card'} role="button">+</span>;
  return (
    <span className={`pcard ${size ?? ''} s${suitOf(card)}`} onClick={onClick} title={title ?? cardToString(card)} role={onClick ? 'button' : undefined}>
      <span>{RANK_CHARS[rankOf(card)]}</span><span>{SUIT_SYMBOLS[suitOf(card)]}</span>
    </span>
  );
}

export function CardText({ cards }: { cards: Card[] }) {
  return <span className="mono">{cards.map((c) => <span key={c} className={`s${suitOf(c)}`}>{RANK_CHARS[rankOf(c)]}{SUIT_SYMBOLS[suitOf(c)]}</span>)}</span>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-label={title}>
        <div className="row"><h3 className="grow">{title}</h3><button onClick={onClose} aria-label="Close">✕</button></div>
        {children}
      </div>
    </div>
  );
}

/**
 * Card picker: choose exactly `count` cards (or up to `count` when `upTo`).
 * Cards in `used` are disabled (duplicate prevention).
 */
export function CardPicker({ count, upTo, used, initial, title, onDone, onClose, random = 'cards', flopMode = 'deal' }: {
  count: number; upTo?: boolean; used: Card[]; initial?: Card[]; title: string; onDone: (cards: Card[]) => void; onClose: () => void;
  /** random dealing offered: plain cards, a flop (drawn with `flopMode`), or a whole board (flop, then turn, then river) */
  random?: 'cards' | 'flop' | 'board' | 'none'; flopMode?: FlopDrawMode;
}) {
  const [chosen, setChosen] = useState<Card[]>(initial ?? []);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const usedSet = new Set(used);
  const toggle = (c: Card) => {
    setErr('');
    if (chosen.includes(c)) setChosen(chosen.filter((x) => x !== c));
    else if (chosen.length < count) {
      const next = [...chosen, c];
      setChosen(next);
      if (next.length === count && !upTo) onDone(next);
    }
  };
  const applyText = () => {
    try {
      const cs = parseCards(text);
      if (cs.some((c) => usedSet.has(c))) throw new Error('One of those cards is already in use');
      if (cs.length > count || (!upTo && cs.length !== count)) throw new Error(`Enter ${upTo ? 'up to ' : ''}${count} card(s)`);
      onDone(cs);
    } catch (e) { setErr((e as Error).message); }
  };
  const rand = (fn: () => Card[], finish: boolean) => {
    try {
      setErr('');
      const next = fn();
      setChosen(next);
      if (finish) onDone(next);
    } catch (e) { setErr((e as Error).message); }
  };
  const fill = () => [...chosen, ...randomCards(count - chosen.length, [...used, ...chosen])];
  const flop = () => drawFlop({ exclude: used, mode: flopMode });
  const next1 = () => [...chosen, drawNextCard(chosen, used)];
  return (
    <Modal title={title} onClose={onClose}>
      {random !== 'none' && (
        <div className="row wrap" style={{ marginBottom: 8 }}>
          {random === 'cards' && <button onClick={() => rand(fill, !upTo)} disabled={chosen.length >= count}>Random {count - chosen.length === 1 ? 'card' : `${count - chosen.length} cards`}</button>}
          {random === 'flop' && <button onClick={() => rand(chosen.length ? fill : flop, true)}>Random flop</button>}
          {random === 'board' && (
            <>
              <button onClick={() => rand(flop, false)}>Random flop</button>
              <button disabled={chosen.length !== 3} onClick={() => rand(next1, false)}>+ Random turn</button>
              <button disabled={chosen.length !== 4} onClick={() => rand(next1, false)}>+ Random river</button>
              <button onClick={() => rand(() => drawBoardTo([], 5, { exclude: used, mode: flopMode }), false)}>Random full board</button>
            </>
          )}
          {random !== 'cards' && <span className="small muted">{flopMode === 'deal' ? 'Flops: real deal odds (22,100)' : 'Flops: each of 1,755 classes equally'} · known cards are skipped</span>}
        </div>
      )}
      {usedSet.size > 0 && <div className="small muted" style={{ marginBottom: 4 }}>Crossed-out cards are already in use (board, hole cards or dead cards) and can't be picked.</div>}
      <div className="picker" style={{ marginBottom: 8 }}>
        {[3, 2, 1, 0].map((s) => RANK_CHARS.split('').reverse().map((_, ri) => {
          const r = 12 - ri;
          const c = r * 4 + s;
          const dis = usedSet.has(c) && !chosen.includes(c);
          return (
            <button key={c} disabled={dis} className={`s${s} ${chosen.includes(c) ? 'chosen' : ''}`} onClick={() => toggle(c)} aria-label={cardToString(c)}>
              {RANK_CHARS[r]}{SUIT_SYMBOLS[s]}
            </button>
          );
        }))}
      </div>
      <div className="row">
        <input placeholder="or type e.g. AsKd" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && applyText()} />
        <button onClick={applyText}>Use text</button>
        <span className="spacer" />
        <span className="muted">{chosen.length}/{count}</span>
        {(upTo || chosen.length === count) && <button className="primary" onClick={() => onDone(chosen)}>Done</button>}
        <button onClick={() => setChosen([])}>Clear</button>
      </div>
      {err && <div className="err">{err}</div>}
    </Modal>
  );
}

export function Tip({ text }: { text: string }) {
  return <span className="badge" title={text} style={{ cursor: 'help' }} aria-label={text}>?</span>;
}

export function Stat({ label, value, tip }: { label: string; value: ReactNode; tip?: string }) {
  return <div className="stat" title={tip}><b>{value}</b><span>{label}</span></div>;
}

export function BucketBar({ shares, raw }: { shares: Record<Bucket, number>; raw?: Record<Bucket, number> }) {
  const tot = BUCKETS.reduce((s, b) => s + shares[b], 0) || 1;
  return (
    <div>
      <div className="bucketbar">
        {BUCKETS.map((b) => <div key={b} className={`bg-${b}`} style={{ width: `${(shares[b] / tot) * 100}%` }} title={`${BUCKET_LONG[b]}: ${pct(shares[b] / tot)}`} />)}
      </div>
      <div className="legend" style={{ marginTop: 4 }}>
        {BUCKETS.map((b) => <span key={b}><i className={`bg-${b}`} />{BUCKET_LABELS[b]} {pct(shares[b] / tot, 0)}{raw ? ` (${num(shares[b], 1)}w / ${raw[b]})` : ''}</span>)}
      </div>
    </div>
  );
}

export function SourceBadge({ source }: { source: string }) {
  const cls = source === 'illustrative' || source === 'template' || source === 'auto' ? 'ill' : source === 'solver' ? 'solver' : 'user';
  const label = source === 'illustrative' ? 'Illustrative baseline' : source === 'template' ? 'Archetype template' : source === 'auto' ? 'Auto assumption' : source === 'solver' ? 'Solver import' : 'User-defined';
  return <span className={`badge ${cls}`}>{label}</span>;
}

/** Export text: shows it in a dialog with Copy and Download (downloads may be blocked in sandboxed frames). */
export function download(name: string, text: string, type = 'application/json') {
  void uiExport(name, text, type);
}

export function readFile(accept: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.onchange = () => {
      const f = inp.files?.[0];
      if (!f) return reject(new Error('No file'));
      f.text().then(resolve, reject);
    };
    inp.click();
  });
}

const PIPS: Record<number, [number, number][]> = {
  1: [[12, 12]],
  2: [[7, 7], [17, 17]],
  3: [[7, 7], [12, 12], [17, 17]],
  4: [[7, 7], [17, 7], [7, 17], [17, 17]],
  5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]],
  6: [[7, 6], [17, 6], [7, 12], [17, 12], [7, 18], [17, 18]],
};

/** Small dice button for random dealing. `label` is the accessible name (e.g. "Random flop"). */
export function DieButton({ pips, label, short, onClick, disabled, title }: { pips: number; label: string; short: string; onClick: () => void; disabled?: boolean; title?: string }) {
  return (
    <button type="button" className="die" onClick={onClick} disabled={disabled} aria-label={label} title={title ?? label}>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="var(--die-face)" stroke="var(--die-edge)" strokeWidth="1.5" />
        {PIPS[pips].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.1" fill="var(--die-pip)" />)}
      </svg>
      <span>{short}</span>
    </button>
  );
}
