import { useMemo, useState } from 'react';
import { useApp } from '../../store/app';
import { useWS } from './context';
import { ActionModel, FrequencyRule, RuleTarget, validateModel, targetLabel, toUserModel, completeDistribution } from '../../engine/actions';
import { bucketsAt, maskFor } from '../../engine/session';
import { BUCKETS, BUCKET_LABELS, Bucket, summarizeBuckets, SecondaryTag, tagLabel } from '../../engine/buckets';
import { MADE_TAG_LABELS, DRAW_TAG_LABELS } from '../../engine/handinfo';
import { rangeStats } from '../../engine/range';
import { tryParseRange, rangeToNotation } from '../../engine/parser';
import { uid } from '../../engine/factory';
import { BucketBar, pct, num, SourceBadge } from '../common';

export function ModelTab() {
  const app = useApp();
  const ws = useWS();
  const { snaps } = ws;
  const k = useMemo(() => {
    if (app.selectedEvent) { const j = snaps.findIndex((s) => s.event?.id === app.selectedEvent); if (j > 0) return j; }
    for (let j = ws.idx; j >= 1; j--) if (snaps[j].event?.kind === 'action' && snaps[j].changes.length) return j;
    return -1;
  }, [app.selectedEvent, snaps, ws.idx]);
  if (k < 1) return <div className="muted">Select an action in the timeline (or step to one) to see and edit the probability model behind it.</div>;
  const sn = snaps[k];
  const ev = sn.event!;
  const ch = sn.changes[0];
  if (ev.kind !== 'action' || !ch) return <div className="muted">Step {k} ({sn.label}) changes no range (fold or board card). Select an action that narrows a range.</div>;
  const pos = ch.position;
  return (
    <div className="col">
      <div><b>Step {k}:</b> {sn.label}</div>
      <ChangeSummary k={k} pos={pos} />
      {ch.kind === 'preflop' ? <PreflopModel k={k} /> : <PostflopModelEditor key={ev.id} k={k} />}
      <div className="muted small">Formula: new weight = previous weight × P(observed action | combo, context). Probabilities below are assumptions you control.</div>
    </div>
  );
}

function ChangeSummary({ k, pos }: { k: number; pos: string }) {
  const ws = useWS();
  const { snaps, session, opts } = ws;
  const before = snaps[k - 1], after = snaps[k];
  const data = useMemo(() => {
    const m = maskFor(session, before.board, pos);
    const sb = rangeStats(before.ranges[pos], m), sa = rangeStats(after.ranges[pos], m);
    const assign = bucketsAt(session, before, pos, opts);
    let retention: Record<Bucket, number> | null = null;
    if (assign) {
      const b = summarizeBuckets(assign, before.ranges[pos], m), a = summarizeBuckets(assign, after.ranges[pos], m);
      retention = {} as Record<Bucket, number>;
      for (const x of BUCKETS) retention[x] = b.weighted[x] > 0 ? a.weighted[x] / b.weighted[x] : NaN;
      return { sb, sa, retention, after: a.weighted };
    }
    return { sb, sa, retention, after: null };
  }, [before, after, pos, session, opts]);
  return (
    <div className="panel" style={{ background: 'var(--panel2)' }}>
      <div className="row small">
        <span>{pos}: weighted {num(data.sb.weightedCombos, 1)} → <b>{num(data.sa.weightedCombos, 1)}</b> ({pct(data.sb.weightedCombos ? data.sa.weightedCombos / data.sb.weightedCombos : 0)} retained) · raw {data.sb.rawCombos} → {data.sa.rawCombos}</span>
      </div>
      {data.retention && (
        <>
          <div className="small muted">Retention by bucket (bucket assignment before the action):</div>
          <div className="legend">{BUCKETS.map((b) => <span key={b}><i className={`bg-${b}`} />{BUCKET_LABELS[b]} {Number.isNaN(data.retention![b]) ? '—' : pct(data.retention![b], 0)}</span>)}</div>
          {data.after && <BucketBar shares={data.after} />}
        </>
      )}
    </div>
  );
}

function PreflopModel({ k }: { k: number }) {
  const ws = useWS();
  const sn = ws.snaps[k];
  const ev = sn.event as Extract<typeof sn.event, { kind: 'action' }>;
  const ch = sn.changes[0];
  const [text, setText] = useState(ev.preflopNotation ?? rangeToNotation(ch.factor));
  const parsed = tryParseRange(text);
  return (
    <div className="col">
      <div className="row"><b>{ch.label}</b><SourceBadge source={ev.preflopNotation || ch.fromChart ? 'user' : 'illustrative'} />{ch.fromChart && <span className="small muted">from your preflop chart</span>}</div>
      <ul className="small" style={{ paddingLeft: 18, margin: 0 }}>{ch.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
      <label>P(action | hand) as weighted notation (e.g. <span className="mono">AA,KK,AKs:0.5</span>; omitted hands = 0):</label>
      <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      {!parsed.ok && <div className="err small">{parsed.error}</div>}
      <div className="row">
        <button className="primary" disabled={!parsed.ok} onClick={() => ws.replaceEvent(ev.id, { ...ev, preflopNotation: text })}>Use this override</button>
        {ev.preflopNotation && <button onClick={() => ws.replaceEvent(ev.id, { ...ev, preflopNotation: null })}>Revert to profile model</button>}
      </div>
    </div>
  );
}

function PostflopModelEditor({ k }: { k: number }) {
  const app = useApp();
  const ws = useWS();
  const sn = ws.snaps[k];
  const ev = sn.event as Extract<typeof sn.event, { kind: 'action' }>;
  const ch = sn.changes[0];
  const used = ch.model!;
  const [draft, setDraft] = useState<ActionModel>(ev.model ? structuredClone(ev.model) : toUserModel(used));
  const editing = !!ev.model || draft.source === 'user';
  const errors = validateModel(draft);
  const acts = draft.actions;
  const setRule = (i: number, r: FrequencyRule) => setDraft({ ...draft, rules: draft.rules.map((x, j) => (j === i ? r : x)) });
  const move = (i: number, d: number) => {
    const rules = [...draft.rules];
    const j = i + d;
    if (j < 0 || j >= rules.length) return;
    [rules[i], rules[j]] = [rules[j], rules[i]];
    setDraft({ ...draft, rules });
  };
  const addRule = (t: RuleTarget) => setDraft({ ...draft, rules: [{ id: uid(), target: t, freqs: Object.fromEntries(acts.map((a) => [a, 1 / acts.length])) }, ...draft.rules] });
  const shown = ev.model ? draft : editing ? draft : used;
  const solverActs = app.solverRefs.flatMap((r) => r.actions.map((a) => ({ ref: r, a })));
  return (
    <div className="col">
      <div className="row">
        <b>{ch.label}</b>
        <SourceBadge source={ev.model ? ev.model.source : 'auto'} />
        <span className="small muted">observed: <b>{used.observed}</b> · legal: {used.actions.join(' / ')}</span>
      </div>
      <ul className="small" style={{ paddingLeft: 18, margin: 0 }}>{(ev.model ? draft.description : used.description).map((a, i) => <li key={i}>{a}</li>)}</ul>
      <div className="small muted">Rules are checked top to bottom; the FIRST matching rule gives the combo's action distribution. Each row must sum to 100%.</div>
      <div className="scroll">
        <table className="t">
          <thead><tr><th>Applies to</th>{acts.map((a) => <th key={a} className="num">{a}{a === used.observed ? ' ★' : ''}</th>)}<th className="num">Σ</th><th /></tr></thead>
          <tbody>
            {shown.rules.map((r, i) => {
              const sum = acts.reduce((s, a) => s + (r.freqs[a] ?? 0), 0);
              return (
                <tr key={r.id}>
                  <td>{targetLabel(r.target)}{r.target.kind === 'notation' && editing && <input defaultValue={r.target.text} onBlur={(e) => setRule(i, { ...r, target: { kind: 'notation', text: e.target.value } })} />}</td>
                  {acts.map((a) => (
                    <td key={a} className="num">
                      {editing ? <input type="number" min={0} max={100} step={1} value={+((r.freqs[a] ?? 0) * 100).toFixed(2)} style={{ width: 58 }}
                        onChange={(e) => setRule(i, { ...r, freqs: { ...r.freqs, [a]: Number(e.target.value) / 100 } })} aria-label={`${a} frequency`} />
                        : pct(r.freqs[a] ?? 0, 0)}
                    </td>
                  ))}
                  <td className={`num ${Math.abs(sum - 1) > 1e-4 ? 'err' : 'ok'}`}>{pct(sum, 0)}</td>
                  <td>{editing && <span className="row" style={{ flexWrap: 'nowrap' }}>
                    <button className="small" title="Fill other actions so the row sums to 100%" onClick={() => setRule(i, { ...r, freqs: completeDistribution(r.freqs, acts, [used.observed]) })}>⇢100</button>
                    <button className="small" onClick={() => move(i, -1)}>↑</button><button className="small" onClick={() => move(i, 1)}>↓</button>
                    <button className="small" onClick={() => setDraft({ ...draft, rules: draft.rules.filter((_, j) => j !== i) })}>✕</button></span>}</td>
                </tr>
              );
            })}
            <tr>
              <td className="muted">Default (no rule matched)</td>
              {acts.map((a) => <td key={a} className="num">{editing ? <input type="number" min={0} max={100} value={+((draft.defaultFreqs[a] ?? 0) * 100).toFixed(2)} style={{ width: 58 }} onChange={(e) => setDraft({ ...draft, defaultFreqs: { ...draft.defaultFreqs, [a]: Number(e.target.value) / 100 } })} /> : pct(shown.defaultFreqs[a] ?? 0, 0)}</td>)}
              <td className="num">{pct(acts.reduce((s, a) => s + (shown.defaultFreqs[a] ?? 0), 0), 0)}</td><td />
            </tr>
          </tbody>
        </table>
      </div>
      {editing && (
        <div className="row">
          <select value="" onChange={(e) => {
            const v = e.target.value;
            if (!v) return;
            const [kind, val] = v.split(':');
            if (kind === 'all') addRule({ kind: 'all' });
            if (kind === 'bucket') addRule({ kind: 'bucket', bucket: val as Bucket });
            if (kind === 'tag') addRule({ kind: 'tag', tag: val as SecondaryTag });
            if (kind === 'notation') addRule({ kind: 'notation', text: 'AA,KK' });
          }}>
            <option value="">+ Add rule for…</option>
            <option value="all">Entire range</option>
            {BUCKETS.map((b) => <option key={b} value={`bucket:${b}`}>Bucket: {BUCKET_LABELS[b]}</option>)}
            {[...Object.keys(MADE_TAG_LABELS), ...Object.keys(DRAW_TAG_LABELS), 'nutBlocker', 'valueBlocker', 'bluffBlocker', 'bluffUnblocker'].map((t) => <option key={t} value={`tag:${t}`}>Tag: {tagLabel(t as SecondaryTag)}</option>)}
            <option value="notation">Hand classes / combos (notation)</option>
          </select>
        </div>
      )}
      {errors.length > 0 && editing && <div className="notice error small">{errors.map((e) => <div key={e}>{e}</div>)}</div>}
      <div className="row">
        {!editing && <button onClick={() => setDraft({ ...toUserModel(used) })}>Customize this model</button>}
        {editing && <button className="primary" disabled={errors.length > 0} onClick={() => { ws.replaceEvent(ev.id, { ...ev, model: { ...draft, observed: used.observed, actions: used.actions } }); app.notify('Model saved; all later ranges recalculated'); }}>Save model & recalculate</button>}
        {ev.model && <button onClick={() => { ws.replaceEvent(ev.id, { ...ev, model: null }); setDraft(toUserModel(used)); }}>Revert to auto model</button>}
      </div>
      {solverActs.length > 0 && (
        <div className="row small">
          <span className="muted">Use imported solver frequencies for “{used.observed}”:</span>
          <select value="" onChange={(e) => {
            const [rid, an] = e.target.value.split('::');
            const s = solverActs.find((x) => x.ref.id === rid && x.a.name === an);
            if (!s) return;
            ws.replaceEvent(ev.id, { ...ev, model: { ...toUserModel(used), source: 'solver', perCombo: s.a.freqs, description: [`Per-combo frequencies imported from "${s.ref.name}" action "${an}" (${s.ref.source}). Combos not listed use the rules below.`] } });
          }}>
            <option value="">choose…</option>
            {solverActs.map((x) => <option key={x.ref.id + x.a.name} value={`${x.ref.id}::${x.a.name}`}>{x.ref.name} → {x.a.name}</option>)}
          </select>
        </div>
      )}
      <div className="small muted">Example: “If the opponent calls a 75% pot turn bet, keep top pair 70%, middle pair 20%, NFD 65%, air 5%” → add Tag rules for Top pair, Middle pair, Nut flush draw and a Bucket rule for Air with those call frequencies. Numbers are your assumptions, not universal truths.</div>
    </div>
  );
}
