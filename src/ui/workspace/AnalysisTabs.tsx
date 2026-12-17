import { useMemo, useState } from 'react';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { bucketsAt, maskFor } from '../../engine/session';
import { summarizeBuckets, BUCKETS, BUCKET_LONG } from '../../engine/buckets';
import { categoryCounts, CATEGORY_KEY_LABELS, compositionShift, explainBlockers, counterfactualBlockers, listBlockedCombos } from '../../engine/blockers';
import { boardContext } from '../../engine/handinfo';
import { drillAll, drillMatches, DRILL_PARENTS, DRILL_LEAF_NOTES, CPFS_TIER_NOTES } from '../../engine/drillBuckets';
import { hlColor, hlName, drillChildren } from '../drillColors';
import { NUM_COMBOS } from '../../engine/combos';
import { parseCards, Card } from '../../engine/cards';
import { BucketBar, CardText, CardPicker, pct, num } from '../common';

export function BucketsTab() {
  const app = useApp();
  const ws = useWS();
  const { snap, session, opts } = ws;
  const players = Object.keys(snap.ranges).filter((p) => !snap.folded[p]);
  const isOn = (pos: string, k: string) => !!app.highlight && app.highlight.pos === pos && app.highlight.keys.includes(k);
  /** click: colour only this bucket; shift/ctrl-click: add or remove it; click again: clear */
  const toggle = (pos: string, k: string, add: boolean) => {
    const cur = app.highlight && app.highlight.pos === pos ? app.highlight.keys : [];
    const keys = add ? (cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]) : cur.length === 1 && cur[0] === k ? [] : [k];
    app.set({ highlight: keys.length ? { pos, keys } : null, viewPos: pos });
  };
  const setKeys = (pos: string, keys: string[]) => app.set({ highlight: keys.length ? { pos, keys } : null, viewPos: pos });
  const data = useMemo(() => {
    if (snap.board.length < 3) return null;
    const ctx = boardContext(snap.board);
    return players.map((p) => {
      const mask = maskFor(session, snap.board, p);
      const assign = bucketsAt(session, snap, p, opts)!;
      const sum = summarizeBuckets(assign, snap.ranges[p], mask);
      // nut advantage: weighted share of combos in the top 2% / 10% of all possible holdings by current strength
      let tot = 0, nut = 0, top10 = 0;
      for (let i = 0; i < NUM_COMBOS; i++) {
        if (!mask[i] || ctx.scores[i] < 0) continue;
        const w = snap.ranges[p][i];
        if (!(w > 0)) continue;
        tot += w;
        if (ctx.scores[i] === ctx.nutScore) nut += w;
        if (ctx.rawStrength[i] >= 0.9) top10 += w;
      }
      // Flop Drill buckets / sub-buckets: weighted and raw counts per highlight key
      const drill = drillAll(snap.board)!;
      const dw: Record<string, number> = {}, dr: Record<string, number> = {};
      let dtot = 0, draw = 0;
      for (let i = 0; i < NUM_COMBOS; i++) {
        const w = snap.ranges[p][i];
        if (!mask[i] || !(w > 0) || !drill[i]) continue;
        dtot += w; draw++;
        for (let pi = 0; pi < 6; pi++) for (const k of [`p:${pi}`, ...drillChildren(pi)]) if (drillMatches(drill[i], k)) { dw[k] = (dw[k] ?? 0) + w; dr[k] = (dr[k] ?? 0) + 1; }
      }
      return { p, sum, nutShare: tot ? nut / tot : 0, top10: tot ? top10 / tot : 0, nutW: nut, top10W: top10, dw, dr, dtot, draw, mask, assign, drill };
    });
  }, [snap, session, opts, players.join()]);
  if (!data) return <div className="muted">Six-bucket classification starts on the flop. Deal a flop to see CPFS / Thick / Thin / SDV / Draws / Air.</div>;
  return (
    <div className="col">
      {data.map((d) => {
        const keysOn = app.highlight && app.highlight.pos === d.p ? app.highlight.keys : [];
        const selW = (() => { let w = 0, r = 0; if (!keysOn.length) return null; for (let i = 0; i < NUM_COMBOS; i++) { const wt = snap.ranges[d.p][i]; if (!d.mask[i] || !(wt > 0)) continue; if (keysOn.some((k) => (k.startsWith('e:') ? d.assign[i]?.bucket === k.slice(2) : drillMatches(d.drill[i], k)))) { w += wt; r++; } } return { w, r }; })();
        const engineKeys = BUCKETS.map((b) => `e:${b}`);
        const drillParents = DRILL_PARENTS.map((_, i) => `p:${i}`);
        const drillSubs = DRILL_PARENTS.flatMap((_, i) => drillChildren(i).filter((k) => d.dr[k]));
        const cb = (k: string) => (
          <input type="checkbox" checked={isOn(d.p, k)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(d.p, k, true)} aria-label={`Select ${hlName(k)} for ${d.p}`} />
        );
        const tools = (all: string[], label: string) => (
          <span className="row" style={{ gap: 4 }}>
            <button className="small" onClick={() => setKeys(d.p, [...new Set([...keysOn, ...all])])}>Select all {label}</button>
            <button className="small" disabled={!all.some((k) => keysOn.includes(k))} onClick={() => setKeys(d.p, keysOn.filter((k) => !all.includes(k)))}>Deselect {label}</button>
          </span>
        );
        const totalRow = (w: number, r: number, label = 'Total') => <tr className="tot"><td colSpan={2}>{label}</td><td className="num">{num(w, 1)}</td><td className="num">{r}</td><td className="num">{pct(1)}</td></tr>;
        return (
        <div key={d.p} className="col">
          <div className="row">
            <b>{d.p}{session.seats.find((s) => s.position === d.p)?.isHero ? ' (hero)' : ''}</b>
            <span className="spacer" />
            <button className="small" disabled={!keysOn.length} onClick={() => setKeys(d.p, [])}>Deselect all</button>
          </div>
          <BucketBar shares={d.sum.weighted} />
          <div className="row"><span className="small muted">Engine buckets</span><span className="spacer" />{tools(engineKeys, 'buckets')}</div>
          <table className="t">
            <thead><tr><th style={{ width: 24 }} /><th>Bucket</th><th className="num">Weighted</th><th className="num">Raw</th><th className="num">Share</th></tr></thead>
            <tbody>
              {BUCKETS.map((b) => <tr key={b} className={`clickable ${isOn(d.p, `e:${b}`) ? 'hl-on' : ''}`} onClick={(e) => toggle(d.p, `e:${b}`, e.shiftKey || e.ctrlKey || e.metaKey)} title="Click to colour only these combos in the matrix; tick the boxes (or Shift/Ctrl-click) to combine"><td>{cb(`e:${b}`)}</td><td><i className={`bg-${b}`} style={{ display: 'inline-block', width: 10, height: 10, marginRight: 4 }} />{BUCKET_LONG[b]}</td><td className="num">{num(d.sum.weighted[b], 1)}</td><td className="num">{d.sum.raw[b]}</td><td className="num">{pct(d.sum.total ? d.sum.weighted[b] / d.sum.total : 0)}</td></tr>)}
              {totalRow(d.sum.total, BUCKETS.reduce((t, b) => t + d.sum.raw[b], 0))}
            </tbody>
          </table>
          <details open>
            <summary>Flop Drill buckets &amp; sub-buckets</summary>
            <div className="row" style={{ margin: '4px 0' }}>{tools(drillParents, 'buckets')}{tools(drillSubs, 'sub-buckets')}</div>
            <table className="t">
              <thead><tr><th style={{ width: 24 }} /><th>Bucket / sub-bucket</th><th className="num">Weighted</th><th className="num">Raw</th><th className="num">Share</th></tr></thead>
              <tbody>
                {DRILL_PARENTS.flatMap((name, pi) => {
                  const pk = `p:${pi}`;
                  const kids = drillChildren(pi).filter((k) => d.dr[k]);
                  const row = (k: string, label: string, sub: boolean, title: string) => (
                    <tr key={k} className={`clickable ${sub ? 'sub' : ''} ${isOn(d.p, k) ? 'hl-on' : ''}`} onClick={(e) => toggle(d.p, k, e.shiftKey || e.ctrlKey || e.metaKey)} title={title}>
                      <td>{cb(k)}</td>
                      <td><i style={{ display: 'inline-block', width: 10, height: 10, marginRight: 4, borderRadius: 2, background: hlColor(k) }} />{sub ? label : <b>{label}</b>}
                        {!sub && kids.length > 1 && <button className="small" style={{ marginLeft: 6, minHeight: 0, padding: '0 5px' }} onClick={(e) => { e.stopPropagation(); const allOn = kids.every((x) => keysOn.includes(x)); setKeys(d.p, allOn ? keysOn.filter((x) => !kids.includes(x)) : [...new Set([...keysOn, ...kids])]); }} title={`Select or deselect all ${name} sub-buckets at once`}>{kids.every((x) => keysOn.includes(x)) ? 'deselect subs' : 'all subs'}</button>}
                      </td>
                      <td className="num">{num(d.dw[k] ?? 0, 1)}</td><td className="num">{d.dr[k] ?? 0}</td><td className="num">{pct(d.dtot ? (d.dw[k] ?? 0) / d.dtot : 0)}</td>
                    </tr>
                  );
                  return [
                    row(pk, name, false, 'Click to colour only these combos in the matrix; tick the boxes (or Shift/Ctrl-click) to combine'),
                    ...kids.map((k) => row(k, hlName(k).split(' · ')[1], true, k.startsWith('l:') ? DRILL_LEAF_NOTES[Number(k.slice(2))] : k.startsWith('t:') ? `CPFS tier: ${CPFS_TIER_NOTES[Number(k.slice(2))]}` : 'Thick value type')),
                    ...(kids.length ? [<tr key={`st-${pi}`} className="subtot"><td /><td>Subtotal {name}</td><td className="num">{num(kids.reduce((t, k) => t + (d.dw[k] ?? 0), 0), 1)}</td><td className="num">{kids.reduce((t, k) => t + (d.dr[k] ?? 0), 0)}</td><td className="num">{pct(d.dtot ? kids.reduce((t, k) => t + (d.dw[k] ?? 0), 0) / d.dtot : 0)}</td></tr>] : []),
                  ];
                })}
                {totalRow(d.dtot, d.draw)}
              </tbody>
            </table>
            <div className="small muted">The drill's rules for any two cards on this board (same as the Flop Bucket Drill). The engine buckets above grade hands against the opponent's range, so the two can differ.</div>
          </details>
          {selW && <div className="small sel-sum">Selected ({keysOn.length} row{keysOn.length > 1 ? 's' : ''}, each combo counted once): <b>{num(selW.w, 1)}</b> weighted · <b>{selW.r}</b> raw · <b>{pct(d.sum.total ? selW.w / d.sum.total : 0)}</b> of {d.p}'s range</div>}
          <div className="small">Nut share: <b>{pct(d.nutShare)}</b> ({num(d.nutW, 1)}w) · Top-10%-strength share: <b>{pct(d.top10)}</b> ({num(d.top10W, 1)}w)</div>
        </div>
        );
      })}
      {data.length === 2 && (
        <div className="notice info small">
          Nut advantage (current nuts / top-10% holdings, weighted share): {data[0].p} {pct(data[0].top10)} vs {data[1].p} {pct(data[1].top10)} → {data[0].top10 > data[1].top10 ? data[0].p : data[1].p} has the stronger top end. For overall range advantage run “Equity → Range vs range”.
        </div>
      )}
      <div className="muted small">Click a bucket row to colour its combos in the matrix; tick boxes, Shift/Ctrl-click or the Select-all buttons to combine several. Each combo has exactly one primary bucket; tags overlap. Bucket rules depend on board, SPR, the opposing range and the opponent's calling tendency; thresholds are editable in Settings; individual combos can be overridden in the inspector.</div>
    </div>
  );
}

export function BlockersTab() {
  const ws = useWS();
  const { snap, session, opts } = ws;
  const [alt, setAlt] = useState('AhKc, AsJs, 9s8s, QhJh');
  /** cards to analyse: hero's cards by default, or any two cards picked here (no hero cards needed) */
  const [picked, setPicked] = useState<Card[] | null>(null);
  const [pick, setPick] = useState(false);
  const pickedOk = picked && picked.length === 2 && !picked.some((c) => snap.board.includes(c) || session.deadCards.includes(c));
  const hero = pickedOk ? picked! : session.heroCards.length === 2 ? session.heroCards : [];
  const defaultVillain = ws.session.seats.find((s) => s.position === ws.pos)?.isHero ? Object.keys(snap.ranges).find((p) => p !== ws.pos) ?? ws.pos : ws.pos;
  const [vSel, setVSel] = useState<string | null>(null);
  const villain = vSel && snap.ranges[vSel] ? vSel : defaultVillain;
  const range = snap.ranges[villain];
  const base = ws.baseMask;
  const assign = useMemo(() => (snap.board.length >= 3 ? bucketsAt(session, snap, villain, opts) : null), [session, snap, villain, opts]);
  const counts = useMemo(() => (snap.board.length >= 3 ? categoryCounts(snap.board, hero, session.deadCards, range) : null), [snap.board, hero, session.deadCards, range]);
  const chooser = (
    <div className="row">
      <span className="small">Cards:</span>
      {hero.length === 2 ? <CardText cards={hero} /> : <span className="muted small">none</span>}
      <button className="small" onClick={() => setPick(true)}>{hero.length === 2 ? 'Change cards' : 'Choose 2 cards'}</button>
      {pickedOk && session.heroCards.length === 2 && <button className="small" onClick={() => setPicked(null)}>Use hero's cards</button>}
      <span className="small">Range:</span>
      <select value={villain} onChange={(e) => setVSel(e.target.value)} aria-label="Range to analyse">{Object.keys(snap.ranges).filter((p) => !snap.folded[p]).map((p) => <option key={p}>{p}</option>)}</select>
      {pick && <CardPicker count={2} title="Cards to analyse as blockers" used={[...snap.board, ...session.deadCards]} random="cards" onClose={() => setPick(false)} onDone={(cs) => { setPicked(cs); setPick(false); }} />}
    </div>
  );
  if (hero.length !== 2) return <div className="col">{chooser}<div className="muted small">Pick any two cards (or enter hero cards in Setup) to see which combos of the opponent's range they block and how that changes its make-up.</div></div>;
  const blocked = listBlockedCombos(range, base, hero);
  const blockedW = blocked.reduce((s, b) => s + b.weight, 0);
  let byBoard = 0;
  for (let i = 0; i < NUM_COMBOS; i++) if (!base[i] && range[i] > 0) byBoard++;
  const expl = assign ? explainBlockers(snap.board, hero, range, assign, base) : null;
  const shift = assign ? compositionShift(range, assign, base, hero) : null;
  let cands: Card[][] = [];
  try { cands = [hero, ...alt.split(',').map((t) => parseCards(t.trim())).filter((c) => c.length === 2 && !c.some((x) => snap.board.includes(x)))]; } catch { cands = [hero]; }
  const cf = assign ? counterfactualBlockers(snap.board, cands, range, assign, base) : [];
  return (
    <div className="col">
      {chooser}
      <div className="small">Range analysed: <b>{villain}</b> at step {ws.idx}. Cards: <CardText cards={hero} />{pickedOk ? ' (picked here)' : ' (hero)'}. {session.mode === 'range' && <span className="warn">Mode B: hero cards are not removed from ranges elsewhere; this tab shows what they WOULD block.</span>}</div>
      <div className="kv">
        <span>Blocked by these cards</span><span>{blocked.length} combos · {num(blockedW)} weighted</span>
        <span>Blocked by board/dead</span><span>{byBoard} combos with weight</span>
      </div>
      {counts && (
        <table className="t">
          <thead><tr><th>Category</th><th className="num" title="Possible given board/dead, ignoring these cards">Theoretical</th><th className="num">These cards block</th><th className="num">Remaining</th><th className="num">In range before → after</th></tr></thead>
          <tbody>{counts.map((c) => <tr key={c.key}><td>{CATEGORY_KEY_LABELS[c.key]}</td><td className="num">{c.theoretical}</td><td className="num">{c.blockedByHero}</td><td className="num">{c.remaining}</td><td className="num">{num(c.weightedBefore, 1)} → {num(c.weightedAfter, 1)}</td></tr>)}</tbody>
        </table>
      )}
      {expl && shift && (
        <div className="panel" style={{ background: 'var(--panel2)' }}>
          <b>{expl.headline}</b>
          <ul className="small" style={{ paddingLeft: 18, margin: '4px 0' }}>{expl.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          <div className="grid2"><div><div className="small muted">Before removal</div><BucketBar shares={shift.before} /></div><div><div className="small muted">After removal</div><BucketBar shares={shift.after} /></div></div>
        </div>
      )}
      {blocked.length > 0 && <details><summary>Blocked combos ({blocked.length})</summary><div className="mono small">{blocked.map((b) => `${b.label} ${pct(b.weight, 0)}`).join(' · ')}</div></details>}
      {assign && (
        <div className="col">
          <h4>Counterfactual hero holdings</h4>
          <input value={alt} onChange={(e) => setAlt(e.target.value)} placeholder="AhKc, AsJs, …" />
          <table className="t">
            <thead><tr><th>Hand</th><th className="num">Removes</th><th className="num">Value share after</th><th className="num">Air+draw share after</th><th className="num">Nut combos left</th><th className="num">Eq (river)</th></tr></thead>
            <tbody>{cf.map((r) => <tr key={r.label}><td className="mono">{r.label}</td><td className="num">{num(r.removed)}</td><td className="num">{pct(r.valueShareAfter)}</td><td className="num">{pct(r.bluffShareAfter)}</td><td className="num">{num(r.nutCombosRemaining, 1)}</td><td className="num">{r.equityVsRange === null ? '—' : pct(r.equityVsRange)}</td></tr>)}</tbody>
          </table>
          <div className="muted small">Value = CPFS+Thick+Thin; bluffs = Air+Draws of the opponent's assigned range. A better bluff-catcher removes value and leaves bluffs. Blockers never make an action profitable on their own.</div>
        </div>
      )}
    </div>
  );
}
