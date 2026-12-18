import { useState } from 'react';
import { uiConfirm, uiPrompt } from '../dialogs';
import { useApp } from '../../store/app';
import { PlayerProfile, STAT_KEYS, STAT_LABELS, TENDENCY_KEYS, TENDENCY_LABELS, dataConfidence, PROFILE_TEMPLATES, makeProfileFromTemplate } from '../../engine/profiles';
import { uid } from '../../engine/factory';
import { SourceBadge, pct } from '../common';

export function Profiles() {
  const app = useApp();
  const [selId, setSelId] = useState(app.profiles[0]?.id);
  const p = app.profiles.find((x) => x.id === selId) ?? app.profiles[0];
  const [obsNick, setObsNick] = useState('');
  const [obsText, setObsText] = useState('');
  const upd = (fn: (x: PlayerProfile) => void) => { const c = structuredClone(p); fn(c); c.source = c.id.startsWith('tmpl-') ? 'template' : 'user'; app.saveProfile(c); };
  const conf = dataConfidence(p);
  const [saved, setSaved] = useState(0);
  const updS = (fn: (x: PlayerProfile) => void) => { upd(fn); setSaved(Date.now()); };
  const create = async (from: PlayerProfile, suggested: string) => {
    const name = await uiPrompt('Name for the new opponent profile:', suggested, 'New opponent profile');
    if (!name?.trim()) return;
    const np: PlayerProfile = { ...structuredClone(from), id: `user-${uid()}`, source: 'user', name: name.trim() };
    app.saveProfile(np);
    setSelId(np.id);
    app.notify(`Saved new profile "${np.name}"`);
  };
  const remove = async () => {
    if (!(await uiConfirm(`Delete the profile "${p.name}"? This cannot be undone. Hands whose seats use it fall back to the Unknown profile.`, { title: 'Delete profile', ok: 'Delete', danger: true }))) return;
    const i = app.profiles.findIndex((x) => x.id === p.id);
    app.deleteProfile(p.id);
    const rest = useApp.getState().profiles;
    setSelId(rest[Math.max(0, Math.min(i, rest.length - 1))]?.id);
    app.notify(`Deleted profile "${p.name}"`);
  };
  const obs = app.observations.filter((o) => o.profileId === p.id);
  return (
    <div className="grid2" style={{ gridTemplateColumns: 'minmax(220px, 280px) 1fr', alignItems: 'start' }}>
      <div className="panel col">
        <h3>Opponent profiles</h3>
        {app.profiles.map((x) => <button key={x.id} className={x.id === p.id ? 'active' : ''} style={{ textAlign: 'left' }} onClick={() => setSelId(x.id)}>{x.name} <span className="muted small">{x.source === 'template' ? 'template' : 'custom'}</span></button>)}
        <button className="primary" onClick={() => void create(makeProfileFromTemplate('unknown'), 'New opponent')}>+ New opponent</button>
        <div className="row">
          <select value="" aria-label="New profile from template" onChange={(e) => { if (!e.target.value) return; const k = e.target.value; void create(makeProfileFromTemplate(k), `Custom (${PROFILE_TEMPLATES.find((t) => t.key === k)?.name})`); }}>
            <option value="">+ New custom profile from…</option>
            {PROFILE_TEMPLATES.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
          </select>
        </div>
      </div>
      <div className="panel col">
        <div className="row">
          <input value={p.name} onChange={(e) => updS((x) => (x.name = e.target.value))} className="grow" aria-label="Profile name" />
          <SourceBadge source={p.source} />
          <button className="small" onClick={() => void create(p, `${p.name} (copy)`)} title="Save these numbers as a new opponent profile">Save as new opponent…</button>
          {!p.id.startsWith('tmpl-') && <button className="danger small" onClick={() => void remove()}>Delete</button>}
          {p.id.startsWith('tmpl-') && <button className="small" onClick={async () => { if (await uiConfirm(`Reset "${p.name}" to its original numbers?`, { title: 'Reset template', ok: 'Reset' })) app.deleteProfile(p.id); }}>Reset template</button>}
        </div>
        <div className="small muted prof-bar" data-testid="profile-autosave">{saved && Date.now() - saved < 60000 ? <b className="ok">✓ Saved</b> : 'Changes save automatically'} — they apply at once to hands that use this profile, the preflop chart editor's opponent dropdown and the range editor's quick select.</div>
        <div className="notice small">Archetype numbers are editable assumptions, not measured population statistics for any casino. {conf.message}</div>
        <div className="row"><label>Hands observed</label><input type="number" min={0} value={p.sampleHands} onChange={(e) => updS((x) => (x.sampleHands = Number(e.target.value)))} /><span className="badge">data confidence: {conf.level}</span></div>
        <h4>Frequencies (low / baseline / high)</h4>
        <table className="t">
          <thead><tr><th>Stat</th><th className="num">Low</th><th className="num">Baseline</th><th className="num">High</th></tr></thead>
          <tbody>
            {STAT_KEYS.map((k) => (
              <tr key={k}>
                <td>{STAT_LABELS[k]}</td>
                {(['low', 'base', 'high'] as const).map((lv) => (
                  <td key={lv} className="num"><input type="number" min={0} max={100} step={1} value={+(p.stats[k][lv] * 100).toFixed(1)} style={{ width: 64 }} onChange={(e) => updS((x) => (x.stats[k][lv] = Math.max(0, Math.min(1, Number(e.target.value) / 100))))} aria-label={`${STAT_LABELS[k]} ${lv}`} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <h4>Tendencies (0 = low, 50 = neutral, 100 = high)</h4>
        <div className="kv">
          {TENDENCY_KEYS.map((k) => [
            <span key={k + 'l'}>{TENDENCY_LABELS[k]}</span>,
            <span key={k + 'v'} className="row"><input type="range" min={0} max={1} step={0.05} value={p.tendencies[k]} onChange={(e) => updS((x) => (x.tendencies[k] = Number(e.target.value)))} aria-label={TENDENCY_LABELS[k]} /><span className="mono">{pct(p.tendencies[k], 0)}</span></span>,
          ])}
        </div>
        <textarea rows={3} value={p.notes} onChange={(e) => updS((x) => (x.notes = e.target.value))} placeholder="Notes" />
        <div className="muted small">How profiles are used: preflop widths scale with PFR/VPIP/3-bet/limp/cold-call; postflop auto models calibrate bucket propensities so the range-wide bet / continue frequency equals the stat for the chosen estimate level. They shift probabilities; they never deterministically include or exclude hands.</div>
        <h4>Private observations</h4>
        <div className="row"><input placeholder="private nickname (e.g. 'Seat 4 cap guy')" value={obsNick} onChange={(e) => setObsNick(e.target.value)} /><input className="grow" placeholder="observation" value={obsText} onChange={(e) => setObsText(e.target.value)} />
          <button disabled={!obsNick || !obsText} onClick={() => { app.saveObservation({ id: uid(), nickname: obsNick, profileId: p.id, createdAt: Date.now(), text: obsText, tags: [] }); setObsText(''); }}>Add</button></div>
        <table className="t"><tbody>{obs.map((o) => <tr key={o.id}><td className="small muted">{new Date(o.createdAt).toLocaleDateString()}</td><td><b>{o.nickname}</b></td><td>{o.text}</td><td><button className="small" onClick={() => app.deleteObservation(o.id)}>✕</button></td></tr>)}</tbody></table>
        {!obs.length && <div className="muted small">Observations are stored only on this device.</div>}
      </div>
    </div>
  );
}
