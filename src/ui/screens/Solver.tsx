import { useState } from 'react';
import { uiConfirm } from '../dialogs';
import { useApp } from '../../store/app';
import { importPioRange, importSolverCSV, importSolverJSON, ImportResult, referenceWeights } from '../../engine/solver';
import { RangeMatrix } from '../RangeMatrix';
import { rangeStats } from '../../engine/range';
import { rangeToNotation } from '../../engine/parser';
import { download, readFile } from '../common';

export function Solver() {
  const app = useApp();
  const [fmt, setFmt] = useState<'pio' | 'csv' | 'json'>('pio');
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [position, setPosition] = useState('BB');
  const [board, setBoard] = useState('');
  const [node, setNode] = useState('');
  const [source, setSource] = useState('PioSOLVER export');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [view, setView] = useState<string | null>(null);
  const doImport = () => {
    const meta = { name: name || 'Imported solver range', position, board, node, source };
    let r: ImportResult;
    try { r = fmt === 'pio' ? importPioRange(text, meta) : fmt === 'csv' ? importSolverCSV(text, meta) : importSolverJSON(text); }
    catch (e) { r = { ok: false, errors: [(e as Error).message], warnings: [] }; }
    setResult(r);
    if (r.ok && r.reference) { app.saveSolverRef(r.reference); app.notify('Solver data imported'); setView(r.reference.id); }
  };
  const ref = app.solverRefs.find((r) => r.id === view);
  return (
    <div className="col" style={{ maxWidth: 1100 }}>
      <h2>Solver integration</h2>
      <div className="notice">
        <b>Status: import adapter only.</b> No solver is bundled, contacted or emulated. A browser app cannot launch PioSOLVER, so direct Universal Poker Interface (UPI) control is not implemented; the planned desktop bridge is documented in docs/SOLVER_INTEGRATION.md. Import ranges and action frequencies that you exported from your own licensed solver. Imported data is labelled “Solver import” everywhere and is never mixed with RangeLab estimates.
      </div>
      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="panel col">
          <h3>Import</h3>
          <div className="row">
            <select value={fmt} onChange={(e) => setFmt(e.target.value as typeof fmt)}>
              <option value="pio">Pio-style range string (AA:1,AKs:0.5,AhKh:0.25)</option>
              <option value="csv">CSV (combo,weight or combo,action1,action2…)</option>
              <option value="json">JSON (rangelab-solver-v1)</option>
            </select>
            <button onClick={async () => { try { setText(await readFile('.txt,.csv,.json')); } catch { /* cancelled */ } }}>Load file…</button>
          </div>
          {fmt !== 'json' && (
            <div className="kv">
              <span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} />
              <span>Position</span><input value={position} onChange={(e) => setPosition(e.target.value)} />
              <span>Board</span><input value={board} onChange={(e) => setBoard(e.target.value)} placeholder="Ks8s4d (blank = preflop)" />
              <span>Node</span><input value={node} onChange={(e) => setNode(e.target.value)} placeholder="BTN vs BB SRP, flop, BB x, BTN b33" />
              <span>Source</span><input value={source} onChange={(e) => setSource(e.target.value)} />
            </div>
          )}
          <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={fmt === 'csv' ? 'combo,check,bet33\nAsKs,0.25,0.75\nQQ,1,0' : fmt === 'json' ? '{"format":"rangelab-solver-v1","name":"…","board":"Ks8s4d","ranges":[{"position":"BB","range":"AA:1,KK:0.5"}],"actions":[{"name":"bet33","combos":{"AsKs":0.25}}]}' : 'AA:1,KK:1,AKs:0.5,AhKh:0.25'} />
          <button className="primary" disabled={!text.trim()} onClick={doImport}>Validate & import</button>
          {result && !result.ok && <div className="notice error">{result.errors.slice(0, 12).map((e) => <div key={e}>{e}</div>)}</div>}
          {result?.warnings.map((w) => <div key={w} className="warn small">{w}</div>)}
        </div>
        <div className="panel col">
          <h3>Solver references ({app.solverRefs.length})</h3>
          <table className="t"><tbody>
            {app.solverRefs.map((r) => (
              <tr key={r.id} className={`clickable ${r.id === view ? 'sel' : ''}`} onClick={() => setView(r.id)}>
                <td>{r.name}<div className="small muted">{r.source} · {r.board || 'preflop'} · {r.node}</div></td>
                <td className="small">{r.ranges.length} range(s), {r.actions.length} action(s)</td>
                <td><button className="small" onClick={(e) => { e.stopPropagation(); download(`${r.name}.json`, JSON.stringify(r, null, 2)); }}>Export</button>
                  <button className="small danger" onClick={async (e) => { e.stopPropagation(); if (await uiConfirm('Delete reference?')) app.deleteSolverRef(r.id); }}>✕</button></td>
              </tr>
            ))}
          </tbody></table>
          {ref && (
            <div className="col">
              <b>{ref.name}</b>
              {ref.ranges.map((r) => {
                const w = referenceWeights(ref, r.position);
                return <div key={r.position} className="col"><span className="small">{r.position}: {rangeStats(w, null).weightedCombos.toFixed(1)} weighted combos{' '}
                  <button className="small" onClick={() => { app.savePreset({ id: `solver-${ref.id}-${r.position}`, name: `${ref.name} — ${r.position}`, notation: rangeToNotation(w), source: 'solver', category: 'Solver', description: `Imported from ${ref.source}${ref.board ? `, board ${ref.board}` : ''}${ref.node ? `, ${ref.node}` : ''}`, createdAt: Date.now() }); app.notify('Saved to range library'); }}>Save to range library</button></span><RangeMatrix weights={w} mask={null} mode="weight" selected={[]} onSelect={() => {}} label="solver range" /></div>;
              })}
              {ref.actions.length > 0 && <div className="small">Actions: {ref.actions.map((a) => `${a.name} (${a.freqs.length} combos)`).join(', ')} — usable as per-combo frequencies in the workspace “Action model” tab.</div>}
              <div className="small muted">Compare with your predictions in Workspace → Compare → Predicted vs reference.</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
