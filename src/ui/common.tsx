import { ReactNode, useEffect, useState } from 'react';
import { Card, RANK_CHARS, SUIT_SYMBOLS, rankOf, suitOf, parseCards, cardToString } from '../engine/cards';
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
export function CardPicker({ count, upTo, used, initial, title, onDone, onClose }: {
  count: number; upTo?: boolean; used: Card[]; initial?: Card[]; title: string; onDone: (cards: Card[]) => void; onClose: () => void;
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
  return (
    <Modal title={title} onClose={onClose}>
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

export function download(name: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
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
