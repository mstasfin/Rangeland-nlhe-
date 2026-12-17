import { useMemo, useState } from 'react';
import { uiAlert } from '../dialogs';
import { useApp, FlopStudyEntry } from '../../store/app';
import { flopClasses, flopId, parseFlopId, drawFlop, drawNextCard } from '../../engine/flops';
import { classifyRunoutCard } from '../../engine/board';
import { Card } from '../../engine/cards';
import { HandEvent } from '../../engine/session';
import { RANK_CHARS } from '../../engine/cards';
import { newSession, evId } from '../../engine/factory';
import { CardText, download, readFile, DieButton } from '../common';

export function FlopStudy() {
  const app = useApp();
  const all = useMemo(() => flopClasses(), []);
  const [high, setHigh] = useState('');
  const [paired, setPaired] = useState('');
  const [suits, setSuits] = useState('');
  const [conn, setConn] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  /** the exact cards dealt for the selected class: flop (one suit assignment), then optional turn and river */
  const [deal, setDeal] = useState<Card[]>([]);
  const mode = app.settings.flopDrawMode;
  const filtered = all.filter((f) => {
    const st = app.flopStudy[f.id]?.status ?? 'new';
    return (!high || f.texture.highCardLabel === high) && (!paired || (paired === 'paired' ? f.texture.paired : !f.texture.paired))
      && (!suits || f.texture.suitPattern === suits) && (!conn || f.texture.connectedness === conn) && (!status || st === status);
  });
  const per = 60;
  const rows = filtered.slice(page * per, page * per + per);
  const weightSum = filtered.reduce((s, f) => s + f.weight, 0);
  const pool = weightSum;
  const done = Object.values(app.flopStudy).filter((x) => x.status === 'done').length;
  const entry = (id: string): FlopStudyEntry => app.flopStudy[id] ?? { id, status: 'new', notes: '', pioFile: '', updatedAt: 0 };
  const selected = all.find((f) => f.id === sel);
  return (
    <div className="col" style={{ maxWidth: 1200 }}>
      <h2>Flop study database</h2>
      <div className="small muted">{all.length} suit-isomorphic flop classes ({new Set(all.map((f) => f.ranks)).size} rank structures, {all.reduce((s, f) => s + f.weight, 0).toLocaleString()} raw flops). Weight = number of raw flops in the class (natural frequency). No solver outputs are stored unless you attach your own file references and notes. Progress: {done} done.</div>
      <div className="row panel">
        <select value={high} onChange={(e) => { setHigh(e.target.value); setPage(0); }}><option value="">High card: any</option>{RANK_CHARS.split('').reverse().map((r) => <option key={r}>{r}</option>)}</select>
        <select value={paired} onChange={(e) => { setPaired(e.target.value); setPage(0); }}><option value="">Paired: any</option><option value="paired">Paired</option><option value="unpaired">Unpaired</option></select>
        <select value={suits} onChange={(e) => { setSuits(e.target.value); setPage(0); }}><option value="">Suits: any</option><option value="rainbow">Rainbow</option><option value="two-tone">Two-tone</option><option value="monotone">Monotone</option></select>
        <select value={conn} onChange={(e) => { setConn(e.target.value); setPage(0); }}><option value="">Connectedness: any</option><option value="connected">Connected</option><option value="semi-connected">Semi-connected</option><option value="disconnected">Disconnected</option></select>
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}><option value="">Status: any</option><option value="new">New</option><option value="studying">Studying</option><option value="done">Done</option></select>
        <span className="muted">{filtered.length} classes · {(weightSum / 22100 * 100).toFixed(2)}% of all flops</span>
        <span className="spacer" />
        <DieButton pips={3} short="flop" label="Random flop" disabled={!filtered.length} onClick={() => {
          try {
            const ids = new Set(filtered.map((f) => f.id));
            const f = drawFlop({ mode, filter: (k) => ids.has(k.id) });
            const id = flopId(f);
            setSel(id); setDeal(f);
            const at = filtered.findIndex((k) => k.id === id);
            if (at >= 0) setPage(Math.floor(at / per));
          } catch (e) { void uiAlert((e as Error).message); }
        }} title={`From the ${filtered.length === all.length ? 'whole database' : 'flops matching your filters'}: ${mode === 'deal' ? `real deal odds, ${pool.toLocaleString()} flops equally likely` : `each of ${filtered.length.toLocaleString()} classes equally likely`} (change in Settings)`} />
        <button onClick={() => download('flop-study.csv', ['flop,status,notes,pioFile', ...Object.values(app.flopStudy).map((e) => `${e.id},${e.status},"${e.notes.replace(/"/g, '""')}","${e.pioFile.replace(/"/g, '""')}"`)].join('\n'), 'text/csv')}>Export CSV</button>
        <button onClick={async () => {
          try {
            const t = await readFile('.csv');
            let n = 0, bad = 0;
            for (const line of t.split(/\r?\n/).slice(1)) {
              if (!line.trim()) continue;
              const cols = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')) ?? [];
              try {
                const id = flopId(parseFlopId(cols[0]));
                const st = (['new', 'studying', 'done'].includes(cols[1]) ? cols[1] : 'studying') as FlopStudyEntry['status'];
                app.saveFlopStudy({ id, status: st, notes: cols[2] ?? '', pioFile: cols[3] ?? '', updatedAt: Date.now() });
                n++;
              } catch { bad++; }
            }
            app.notify(`Imported ${n} flop rows${bad ? `, ${bad} invalid rows skipped` : ''}`);
          } catch (e) { void uiAlert((e as Error).message); }
        }}>Import CSV</button>
      </div>
      <div className="grid2" style={{ gridTemplateColumns: '1fr minmax(280px, 380px)', alignItems: 'start' }}>
        <div className="panel">
          <table className="t">
            <thead><tr><th>Flop</th><th>Ranks</th><th>Texture</th><th className="num">Weight</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id} className={`clickable ${sel === f.id ? 'sel' : ''}`} onClick={() => { setSel(f.id); setDeal(f.cards); }}>
                  <td><CardText cards={f.cards} /></td><td className="mono">{f.ranks}</td>
                  <td className="small">{f.texture.suitPattern} · {f.texture.paired ? 'paired' : f.texture.connectedness} · {f.texture.dynamic}</td>
                  <td className="num">{f.weight}</td><td>{entry(f.id).status}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row"><button disabled={page === 0} onClick={() => setPage(page - 1)}>Prev</button><span>Page {page + 1} / {Math.max(1, Math.ceil(filtered.length / per))}</span><button disabled={(page + 1) * per >= filtered.length} onClick={() => setPage(page + 1)}>Next</button></div>
        </div>
        {selected && (
          <div className="panel col">
            <h3><CardText cards={selected.cards} /> <span className="mono muted small">{selected.id}</span></h3>
            {(() => {
              const flop = deal.length >= 3 && flopId(deal.slice(0, 3)) === selected.id ? deal.slice(0, 3) : selected.cards;
              const run = deal.length >= 3 && flopId(deal.slice(0, 3)) === selected.id ? deal.slice(3) : [];
              const deals = (n: 4 | 5) => { let base = [...flop, ...run].slice(0, n - 1); while (base.length < n - 1) base = [...base, drawNextCard(base)]; setDeal([...base, drawNextCard(base)]); };
              return (
                <div className="col" style={{ gap: 4 }}>
                  <div className="row">
                    <span className="small muted">Dealt</span><CardText cards={flop} />
                    {run.map((c, i) => <span key={c} className="row" style={{ gap: 4 }}><span className="small muted">{i ? 'river' : 'turn'}</span><CardText cards={[c]} /></span>)}
                  </div>
                  {run.map((c, i) => <div key={c} className="small">{i ? 'River' : 'Turn'} <CardText cards={[c]} />: {classifyRunoutCard([...flop, ...run.slice(0, i)], c).tags.join(', ')}</div>)}
                  <div className="row wrap">
                    <span className="dice">
                      <DieButton pips={4} short="turn" label="Random turn" onClick={() => deals(4)} title={run.length ? 'New random turn (river cleared)' : 'Random turn — uniform over the 49 cards left'} />
                      <DieButton pips={5} short="river" label="Random river" onClick={() => deals(5)} title={run.length === 2 ? 'New random river' : 'Random river (deals a turn first if needed)'} />
                    </span>
                    {run.length > 0 && <button className="small" onClick={() => setDeal(flop)}>Clear runout</button>}
                  </div>
                </div>
              );
            })()}
            <div className="small">{selected.texture.tags.join(' · ')} · weight {selected.weight}/22,100 ({(selected.weight / 221).toFixed(3)}%)</div>
            <select value={entry(selected.id).status} onChange={(e) => app.saveFlopStudy({ ...entry(selected.id), status: e.target.value as FlopStudyEntry['status'], updatedAt: Date.now() })}>
              <option value="new">New</option><option value="studying">Studying</option><option value="done">Done</option>
            </select>
            <input placeholder="Solver file reference (e.g. C:\Pio\BTNvBB\Ks8s4d.cfr)" value={entry(selected.id).pioFile} onChange={(e) => app.saveFlopStudy({ ...entry(selected.id), pioFile: e.target.value, updatedAt: Date.now() })} />
            <textarea rows={5} placeholder="Your notes for this flop" value={entry(selected.id).notes} onChange={(e) => app.saveFlopStudy({ ...entry(selected.id), notes: e.target.value, updatedAt: Date.now() })} />
            <button onClick={() => {
              const same = deal.length >= 3 && flopId(deal.slice(0, 3)) === selected.id;
              const flop = same ? deal.slice(0, 3) : selected.cards, run = same ? deal.slice(3) : [];
              const s = newSession(app.configs[0], 'BTN', ['BB'], `Flop study ${selected.id}`);
              const ev: HandEvent[] = [
                { id: evId(), kind: 'action', position: 'BTN', type: 'raise', amount: s.config.bigBlind * 3 },
                { id: evId(), kind: 'action', position: 'BB', type: 'call' },
                { id: evId(), kind: 'board', cards: flop },
              ];
              // a dealt turn/river is added after a check-through so the hand replays legally; edit those actions in the timeline
              for (const c of run) ev.push({ id: evId(), kind: 'action', position: 'BB', type: 'check' }, { id: evId(), kind: 'action', position: 'BTN', type: 'check' }, { id: evId(), kind: 'board', cards: [c] });
              s.lines[0].events = ev;
              app.openSession(s);
            }}>Open as BTN vs BB hand{deal.length > 3 && flopId(deal.slice(0, 3)) === selected.id ? ' (with this runout, checked through)' : ''}</button>
          </div>
        )}
      </div>
    </div>
  );
}
