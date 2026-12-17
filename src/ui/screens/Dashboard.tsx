import { useState } from 'react';
import { uiConfirm, uiAlert } from '../dialogs';
import { useApp } from '../../store/app';
import { newSession, uid, demoSession } from '../../engine/factory';
import { POSITIONS } from '../../engine/game';
import { activeEvents, HandSession } from '../../engine/session';
import { migrateSession } from '../../storage/db';
import { CardPicker, CardText, Modal, PlayingCard, download, readFile } from '../common';

export function Dashboard() {
  const app = useApp();
  const [showNew, setShowNew] = useState(false);
  const acc = app.attempts.length ? app.attempts.filter((a) => a.correct).length / app.attempts.length : null;
  const studied = Object.values(app.flopStudy).filter((f) => f.status === 'done').length;
  return (
    <div className="col" style={{ maxWidth: 1100 }}>
      <h2>RangeLab NLHE</h2>
      <div className="muted">Combination-level range reconstruction for off-table study and post-session review. Not for real-time assistance at the table.</div>
      <div className="dash-cards">
        <Card onClick={() => setShowNew(true)}><h3>＋ New hand</h3><div className="muted small">Configure the game, record actions street by street and watch ranges narrow.</div></Card>
        <Card onClick={() => app.session ? app.go('workspace') : setShowNew(true)}><h3>Continue analysis</h3><div className="muted small">{app.session ? app.session.name : 'No active hand'}</div></Card>
        <Card onClick={() => app.go('training')}><h3>Training</h3><div className="muted small">{app.attempts.length} attempts{acc !== null ? ` · ${(acc * 100).toFixed(0)}% correct` : ''}</div></Card>
        <Card onClick={() => app.go('flops')}><h3>Flop study</h3><div className="muted small">1,755 flop classes · {studied} marked done</div></Card>
        <Card onClick={() => app.go('library')}><h3>Range library</h3><div className="muted small">{app.presets.length} ranges ({app.presets.filter((p) => p.source === 'user').length} yours)</div></Card>
        <Card onClick={() => app.go('equity')}><h3>Equity calculator</h3><div className="muted small">Exact enumeration or seeded Monte Carlo in a background worker.</div></Card>
      </div>
      <div className="panel">
        <div className="row">
          <h3 className="grow">Saved hands ({app.sessions.length})</h3>
          <button onClick={async () => {
            try {
              const data = JSON.parse(await readFile('.json'));
              const list = Array.isArray(data) ? data : [data];
              for (const raw of list) { const s = migrateSession(raw); app.openSession({ ...s, id: uid() }); }
              app.notify(`Imported ${list.length} hand(s)`);
            } catch (e) { void uiAlert(`Import failed: ${(e as Error).message}`); }
          }}>Import hand JSON</button>
          {!app.sessions.some((s) => s.isDemo) && <button onClick={() => app.openSession(demoSession())}>Load demo hand</button>}
        </div>
        <table className="t">
          <thead><tr><th>Name</th><th>Game</th><th>Hero</th><th className="num">Events</th><th>Updated</th><th /></tr></thead>
          <tbody>
            {app.sessions.map((s) => (
              <tr key={s.id}>
                <td><a href="#" onClick={(e) => { e.preventDefault(); app.openSession(s); }}>{s.name}</a> {s.isDemo && <span className="badge ill">DEMO</span>}</td>
                <td className="small">{s.config.name} · {s.config.tableSize}-max</td>
                <td>{s.heroCards.length ? <CardText cards={s.heroCards} /> : '—'} <span className="muted small">{s.seats.find((x) => x.isHero)?.position}</span></td>
                <td className="num">{activeEvents(s).length}{s.lines.length > 1 ? ` (${s.lines.length} lines)` : ''}</td>
                <td className="small muted">{new Date(s.updatedAt).toLocaleString()}</td>
                <td className="row" style={{ flexWrap: 'nowrap' }}>
                  <button className="small" onClick={() => app.openSession({ ...structuredClone(s), id: uid(), name: `${s.name} (copy)`, isDemo: false, createdAt: Date.now() })}>Duplicate</button>
                  <button className="small" onClick={() => download(`${s.name.replace(/[^\w-]+/g, '_')}.json`, JSON.stringify(s, null, 2))}>Export</button>
                  <button className="small danger" onClick={async () => { if (await uiConfirm(`Delete "${s.name}"?`)) app.deleteSession(s.id); }}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!app.sessions.length && <div className="muted">No saved hands yet.</div>}
      </div>
      {showNew && <NewHand onClose={() => setShowNew(false)} />}
    </div>
  );
}

export function NewHand({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [cfgId, setCfgId] = useState(app.configs[0].id);
  const cfg = app.configs.find((c) => c.id === cfgId)!;
  const positions = POSITIONS[cfg.tableSize];
  const [hero, setHero] = useState(positions.includes('BTN') ? 'BTN' : positions[0]);
  const [vill, setVill] = useState<string[]>(['BB']);
  const [cards, setCards] = useState<number[]>([]);
  const [pick, setPick] = useState(false);
  const [name, setName] = useState('');
  const create = () => {
    const s: HandSession = newSession({ ...cfg }, hero, vill.filter((v) => v !== hero), name || `${cfg.name} — ${hero} vs ${vill.join(', ')}`);
    s.heroCards = cards;
    app.openSession(s);
    onClose();
  };
  return (
    <Modal title="New hand" onClose={onClose}>
      <div className="col">
        <div className="row"><label>Game</label><select value={cfgId} onChange={(e) => setCfgId(e.target.value)}>{app.configs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        {cfg.notes && <div className="muted small">{cfg.notes}</div>}
        <div className="row"><label>Hero position</label><select value={hero} onChange={(e) => setHero(e.target.value)}>{positions.map((p) => <option key={p}>{p}</option>)}</select></div>
        <div className="row"><label>Opponents in hand</label>{positions.filter((p) => p !== hero).map((p) => <label key={p}><input type="checkbox" checked={vill.includes(p)} onChange={(e) => setVill(e.target.checked ? [...vill, p] : vill.filter((x) => x !== p))} />{p}</label>)}</div>
        <div className="row"><label>Hero cards</label>{cards.length ? cards.map((c) => <PlayingCard key={c} card={c} onClick={() => setPick(true)} />) : <PlayingCard card={null} onClick={() => setPick(true)} />}<span className="muted small">(optional; needed for Mode A)</span></div>
        <div className="row"><label>Name</label><input className="grow" value={name} onChange={(e) => setName(e.target.value)} placeholder="optional" /></div>
        <div className="row"><span className="spacer" /><button onClick={onClose}>Cancel</button><button className="primary" disabled={!vill.filter((v) => v !== hero).length} onClick={create}>Create hand</button></div>
      </div>
      {pick && <CardPicker count={2} title="Hero cards" used={[]} onClose={() => setPick(false)} onDone={(c) => { setCards(c); setPick(false); }} />}
    </Modal>
  );
}

function Card({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <div className="panel" role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}>{children}</div>
  );
}
