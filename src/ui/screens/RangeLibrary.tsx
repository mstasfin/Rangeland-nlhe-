import { useEffect, useMemo, useRef, useState } from 'react';
import { uiConfirm, uiAlert } from '../dialogs';
import { useApp } from '../../store/app';
import { RangeMatrix } from '../RangeMatrix';
import { parseRange, rangeToNotation, rangeToCSV, rangeFromCSV, tryParseRange } from '../../engine/parser';
import { rangeStats, emptyRange } from '../../engine/range';
import { CLASS_COMBOS, CLASS_NAMES, comboToPretty } from '../../engine/combos';
import { RangePreset } from '../../engine/preflop';
import { uid } from '../../engine/factory';
import { SourceBadge, download, readFile, pct, Tip } from '../common';

export function RangeLibrary() {
  const app = useApp();
  const [selId, setSelId] = useState<string | null>(null);
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const preset = app.presets.find((p) => p.id === selId) ?? null;
  const [weights, setWeights] = useState<Float64Array>(emptyRange());
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [brush, setBrush] = useState(1);
  const [tool, setTool] = useState<'paint' | 'select'>('paint');
  const [sel, setSel] = useState<number[]>([]);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!preset) return;
    const w = parseRange(preset.notation);
    setWeights(w); setText(rangeToNotation(w)); setName(preset.name); setDirty(false);
  }, [selId]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = rangeStats(weights, null);
  const cats = useMemo(() => [...new Set(app.presets.map((p) => p.category))], [app.presets]);
  const list = app.presets.filter((p) => (!cat || p.category === cat) && (!q || p.name.toLowerCase().includes(q.toLowerCase())));
  const update = (w: Float64Array) => { setWeights(w); setText(rangeToNotation(w)); setDirty(true); };
  /** a press on a cell already at the brush weight erases instead (for the whole drag) */
  const erase = useRef(false);
  const paint = (cls: number, start: boolean) => {
    if (tool !== 'paint') return;
    if (start) erase.current = brush > 0 && CLASS_COMBOS[cls].every((id) => Math.abs(weights[id] - brush) < 1e-9);
    const w = new Float64Array(weights);
    for (const id of CLASS_COMBOS[cls]) w[id] = erase.current ? 0 : brush;
    update(w);
  };
  const parsed = tryParseRange(text);
  const save = (asNew: boolean) => {
    const editable = preset && preset.source === 'user' && !asNew;
    const p: RangePreset = {
      id: editable ? preset!.id : uid(), name: name || 'Untitled range', notation: rangeToNotation(weights),
      source: 'user', category: editable ? preset!.category : (preset?.category && asNew ? preset.category : 'Custom'),
      description: editable ? preset!.description : preset ? `Copied from "${preset.name}" (${preset.source}).` : 'User-defined range.', createdAt: Date.now(),
    };
    app.savePreset(p); setSelId(p.id); setDirty(false); app.notify('Range saved');
  };
  return (
    <div className="grid2" style={{ gridTemplateColumns: 'minmax(260px, 340px) 1fr', alignItems: 'start' }}>
      <div className="panel col">
        <h3>Range library</h3>
        <div className="notice small">“Illustrative baseline” ranges are generated study examples (top-X% by RangeLab's playability ordering or hand-written). They are NOT verified GTO or solver ranges.</div>
        <div className="row"><input placeholder="search" value={q} onChange={(e) => setQ(e.target.value)} className="grow" /><select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All</option>{cats.map((c) => <option key={c}>{c}</option>)}</select></div>
        <div className="row">
          <button onClick={() => { setSelId(null); setWeights(emptyRange()); setText(''); setName('New range'); setDirty(false); }}>New</button>
          <button onClick={async () => {
            try {
              const t = await readFile('.txt,.csv,.json');
              let w: Float64Array;
              if (t.trim().startsWith('{') || t.trim().startsWith('[')) {
                const d = JSON.parse(t);
                const arr = Array.isArray(d) ? d : [d];
                for (const x of arr) app.savePreset({ id: uid(), name: String(x.name ?? 'Imported'), notation: rangeToNotation(parseRange(String(x.notation ?? x.range))), source: 'user', category: String(x.category ?? 'Imported'), description: String(x.description ?? 'Imported from JSON'), createdAt: Date.now() });
                app.notify(`Imported ${arr.length} range(s)`); return;
              }
              // CSV if the first line is a "combo,weight"-style header, otherwise range notation
              w = /^\s*(combo|hand)\s*[,;\t]/i.test(t) ? rangeFromCSV(t) : parseRange(t);
              setSelId(null); update(w); setName('Imported range');
            } catch (e) { void uiAlert((e as Error).message); }
          }}>Import</button>
          <button onClick={() => download('rangelab-ranges.json', JSON.stringify(app.presets.filter((p) => p.source !== 'illustrative'), null, 2))}>Export mine</button>
        </div>
        <div className="scroll" style={{ maxHeight: 520 }}>
          <table className="t"><tbody>
            {list.map((p) => (
              <tr key={p.id} className={`clickable ${p.id === selId ? 'sel' : ''}`} onClick={() => setSelId(p.id)}>
                <td>{p.name}<div><SourceBadge source={p.source} /> <span className="muted small">{p.category}</span></div></td>
              </tr>
            ))}
          </tbody></table>
        </div>
      </div>
      <div className="panel col">
        <div className="row">
          <input value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} className="grow" aria-label="Range name" />
          {preset && <SourceBadge source={preset.source} />}
          {dirty && <span className="warn small">unsaved</span>}
        </div>
        {preset && <div className="muted small">{preset.description}</div>}
        <div className="row">
          <span className="stat"><b>{st.rawCombos}</b><span>raw combos</span></span>
          <span className="stat"><b>{st.weightedCombos.toFixed(1)}</b><span>weighted</span></span>
          <span className="stat"><b>{pct(st.percentOfAllHands)}</b><span>of hands</span></span>
        </div>
        <div className="row">
          <button aria-pressed={tool === 'paint'} onClick={() => setTool('paint')}>Paint</button>
          <button aria-pressed={tool === 'select'} onClick={() => setTool('select')}>Select / suit editor</button>
          {tool === 'paint' && <><label>Brush weight</label><input type="range" min={0} max={1} step={0.05} value={brush} onChange={(e) => setBrush(Number(e.target.value))} /><span className="mono">{pct(brush, 0)}</span></>}
          <Tip text="Paint: click or drag to set every combo of a cell to the brush weight (0% erases; clicking a cell already at the brush weight erases it). Select: pick a cell to edit its individual suit combinations." />
        </div>
        <RangeMatrix weights={weights} mask={null} mode="weight" selected={tool === 'select' ? sel : []} onSelect={(c, how) => {
          if (tool !== 'select') return;
          setSel((prev) => { const next = new Set(how === 'replace' ? [] : prev); for (const x of c) { if (how === 'toggle' && next.has(x)) next.delete(x); else next.add(x); } return [...next]; });
        }} onPaint={tool === 'paint' ? paint : undefined} label="Range editor" />
        {tool === 'select' && sel.length > 0 && (
          <div className="col">
            <h4>Suit combinations</h4>
            <div className="row">
              {sel.flatMap((c) => CLASS_COMBOS[c]).map((id) => (
                <label key={id} className="mono" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>{comboToPretty(id)}
                  <input type="number" min={0} max={100} value={Math.round(weights[id] * 100)} style={{ width: 56 }} onChange={(e) => { const w = new Float64Array(weights); w[id] = Math.max(0, Math.min(1, Number(e.target.value) / 100)); update(w); }} />
                </label>
              ))}
            </div>
            <div className="small muted">Selected: {sel.map((c) => CLASS_NAMES[c]).join(', ')}</div>
          </div>
        )}
        <label>Notation (editable)</label>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => { if (parsed.ok) { setWeights(parsed.weights); setDirty(true); } }} />
        {!parsed.ok && <div className="err small">{parsed.error}</div>}
        <div className="row">
          <button className="primary" onClick={() => save(false)} disabled={!parsed.ok}>{preset?.source === 'user' ? 'Save' : 'Save as my range'}</button>
          {preset && <button onClick={() => save(true)}>Duplicate</button>}
          <button onClick={() => download(`${name || 'range'}.txt`, rangeToNotation(weights), 'text/plain')}>Export notation</button>
          <button onClick={() => download(`${name || 'range'}.csv`, rangeToCSV(weights), 'text/csv')}>Export CSV</button>
          <button onClick={() => { navigator.clipboard?.writeText(rangeToNotation(weights)); app.notify('Copied'); }}>Copy</button>
          {preset && preset.source !== 'illustrative' && <button className="danger" onClick={async () => { if (await uiConfirm('Delete this range?')) { app.deletePreset(preset.id); setSelId(null); } }}>Delete</button>}
        </div>
        <div className="muted small">Format: comma-separated tokens; optional weight suffix “:0.5” or “:50%”; explicit combos like AsKs; ranges 22+, A2s+, 77-55, T9s-65s; bracket groups [50]AKo,AQo[/50]. See docs/RANGE_FORMAT.md.</div>
      </div>
    </div>
  );
}
