import { Fragment } from 'react';
import { uiConfirm, uiAlert } from '../dialogs';
import { useApp, DEFAULT_SETTINGS } from '../../store/app';
import { DEFAULT_THRESHOLDS, BucketThresholds } from '../../engine/buckets';
import * as db from '../../storage/db';
import { download, readFile } from '../common';

const THRESHOLD_LABELS: Record<keyof BucketThresholds, string> = {
  cpfsLowSpr: 'CPFS strength cutoff, SPR < 3', cpfsMidSpr: 'CPFS cutoff, SPR 3–8', cpfsHighSpr: 'CPFS cutoff, SPR > 8',
  thick: 'Thick value cutoff', thin: 'Thin value cutoff', sdv: 'Showdown value cutoff', drawOuts: 'Draw: minimum strong outs', thinCallingAdjust: 'Thin-value adjustment vs calling stations',
};

export function SettingsScreen() {
  const app = useApp();
  const s = app.settings;
  const setT = (k: keyof BucketThresholds, v: number) => app.setSettings({ thresholds: { ...s.thresholds, [k]: v } });
  return (
    <div className="col" style={{ maxWidth: 900 }}>
      <h2>Settings</h2>
      <div className="panel col">
        <h3>Appearance</h3>
        <div className="row">
          <label>Theme</label>
          <select value={s.theme} onChange={(e) => app.setSettings({ theme: e.target.value as 'dark' | 'light' })}><option value="dark">Dark</option><option value="light">Light</option></select>
          <label className="row"><input type="checkbox" checked={s.colorblind} onChange={(e) => app.setSettings({ colorblind: e.target.checked })} /> Colorblind-safe palette (Okabe–Ito)</label>
        </div>
      </div>
      <div className="panel col">
        <h3>Engine</h3>
        <div className="kv">
          <span>Auto-model weight floor</span><input type="number" step={0.005} min={0} max={0.2} value={s.floor} onChange={(e) => app.setSettings({ floor: Math.max(0, Math.min(0.2, Number(e.target.value))) })} />
          <span className="small muted" style={{ gridColumn: '1 / -1' }}>Minimum P(action|combo) used by automatic postflop models so that unlikely holdings are down-weighted, not eliminated. Set 0 for hard elimination.</span>
          <span>Preflop weight floor</span><input type="number" step={0.005} min={0} max={0.2} value={s.preflopFloor} onChange={(e) => app.setSettings({ preflopFloor: Math.max(0, Math.min(0.2, Number(e.target.value))) })} />
          <span>Monte Carlo samples</span><input type="number" step={10000} min={1000} value={s.mcSamples} onChange={(e) => app.setSettings({ mcSamples: Math.max(1000, Number(e.target.value)) })} />
          <span>Random seed</span><input type="number" value={s.seed} onChange={(e) => app.setSettings({ seed: Math.floor(Number(e.target.value)) })} />
          <span>Random flops</span>
          <select value={s.flopDrawMode} onChange={(e) => app.setSettings({ flopDrawMode: e.target.value as 'deal' | 'class' })}>
            <option value="deal">Real deal odds · all 22,100 flops equally likely</option>
            <option value="class">Each of the 1,755 flop classes equally likely</option>
          </select>
          <span className="small muted" style={{ gridColumn: '1 / -1' }}>Used by every “Random flop” button. Real deal odds match the table: a rainbow unpaired class (24 flops) comes up 6× as often as a monotone one (4 flops). Class mode over-samples rare textures (monotone, paired, trips) for study. Turn and river cards are always uniform over the cards left in the deck.</span>
          <span>Combo pop-up</span>
          <label><input type="checkbox" checked={s.comboPopup} onChange={(e) => app.setSettings({ comboPopup: e.target.checked })} /> Clicking a range-matrix cell opens a pop-up with its suit combos</label>
          <span>Follow action</span>
          <label><input type="checkbox" checked={s.followAction ?? true} onChange={(e) => app.setSettings({ followAction: e.target.checked })} /> After each action, the matrix switches to the player who is next to act</label>
          <span>Matrix cell number</span>
          <select value={s.cellLabel ?? 'combos'} onChange={(e) => app.setSettings({ cellLabel: e.target.value as 'combos' | 'weight' | 'both' })}>
            <option value="combos">Combos available / total (e.g. 3/4)</option>
            <option value="weight">Average weight %</option>
            <option value="both">Both</option>
          </select>
          <span>Exact-enumeration limit (work units)</span><input type="number" step={1e6} value={s.exactLimit} onChange={(e) => app.setSettings({ exactLimit: Math.max(1e5, Number(e.target.value)) })} />
        </div>
      </div>
      <div className="panel col">
        <h3>Bucket thresholds</h3>
        <div className="small muted">Strength = share of the counter range beaten (ties half). Changing these re-classifies every hand immediately.</div>
        <div className="kv">
          {(Object.keys(DEFAULT_THRESHOLDS) as (keyof BucketThresholds)[]).map((k) => (
            <Fragment key={k}><span>{THRESHOLD_LABELS[k]}</span><input type="number" step={k === 'drawOuts' ? 1 : 0.01} value={s.thresholds[k]} onChange={(e) => setT(k, Number(e.target.value))} /></Fragment>
          ))}
        </div>
        <div><button onClick={() => app.setSettings({ thresholds: DEFAULT_THRESHOLDS })}>Reset thresholds</button></div>
      </div>
      <div className="panel col">
        <h3>Data</h3>
        <div className="small muted">All data stays in this browser (IndexedDB). Nothing is uploaded.</div>
        <div className="row wrap">
          <button onClick={async () => download(`rangelab-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await db.exportBackup()))}>Export full backup</button>
          <button onClick={async () => {
            try {
              const raw = JSON.parse(await readFile('.json'));
              const replace = await uiConfirm('Replace all current data with the backup, or merge the backup into your current data?', { title: 'Import backup', ok: 'Replace everything', cancel: 'Merge', danger: true });
              const r = await db.importBackup(raw, replace ? 'replace' : 'merge');
              await app.reloadAll();
              app.notify(`Backup imported: ${Object.entries(r.counts).map(([k, v]) => `${v} ${k}`).join(', ')}`);
            } catch (e) { void uiAlert(`Import failed: ${(e as Error).message}`); }
          }}>Import backup…</button>
          <button onClick={async () => {
            const demos = app.sessions.filter((x) => x.isDemo);
            for (const d of demos) await app.deleteSession(d.id);
            app.notify(`Removed ${demos.length} demo hand(s)`);
          }}>Remove demo data</button>
          <button onClick={() => app.setSettings(DEFAULT_SETTINGS)}>Reset settings</button>
          <button className="danger" onClick={async () => {
            if (!(await uiConfirm('Delete ALL hands, ranges, profiles, observations, solver imports, training history and settings? Export a backup first. This cannot be undone.', { title: 'Delete all data', ok: 'Delete everything', danger: true }))) return;
            await db.resetAll();
            await db.setKV('demoSeeded', true);
            app.set({ session: null, settings: DEFAULT_SETTINGS });
            await app.reloadAll();
            app.go('dashboard');
            app.notify('All data deleted');
          }}>Delete all data</button>
        </div>
      </div>
      <div className="panel col">
        <h3>Keyboard shortcuts (workspace)</h3>
        <table className="t"><tbody>
          {[['← / →', 'Step back / forward through the hand'], ['Home / End', 'Jump to start / latest'], ['Ctrl+Z', 'Undo'], ['Ctrl+Shift+Z / Ctrl+Y', 'Redo'], ['1–5', 'Matrix colour mode (weight, bucket, action, equity, blockers)'], ['Esc', 'Clear selection'], ['Shift/Ctrl + click', 'Add to selection'], ['Drag', 'Select a block of cells']].map(([k, v]) => <tr key={k}><td className="mono">{k}</td><td>{v}</td></tr>)}
        </tbody></table>
      </div>
      <div className="panel col small">
        <h3>About & limits</h3>
        <p>RangeLab is an off-table study tool. It does not connect to poker clients and must not be used for real-time assistance during play.</p>
        <p>Preflop presets are <b>illustrative</b> starting points, not GTO solutions. Profile statistics are templates until you enter your own data. Rake and game structures are unverified until you edit them. No solver is bundled; solver data appears only if you import it.</p>
      </div>
    </div>
  );
}
