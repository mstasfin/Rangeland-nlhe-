import { useEffect } from 'react';
import { useApp, Screen } from './store/app';
import { Dashboard } from './ui/screens/Dashboard';
import { Workspace } from './ui/workspace/Workspace';
import { RangeLibrary } from './ui/screens/RangeLibrary';
import { EquityCalc } from './ui/screens/EquityCalc';
import { Profiles } from './ui/screens/Profiles';
import { Solver } from './ui/screens/Solver';
import { FlopStudy } from './ui/screens/FlopStudy';
import { Training } from './ui/screens/Training';
import { SettingsScreen } from './ui/screens/Settings';
import { DialogHost } from './ui/dialogs';

const NAV: [Screen, string][] = [
  ['dashboard', 'Dashboard'], ['workspace', 'Hand workspace'], ['library', 'Range library'], ['equity', 'Equity calculator'],
  ['profiles', 'Opponent profiles'], ['flops', 'Flop study'], ['training', 'Training'], ['solver', 'Solver imports'], ['settings', 'Settings'],
];

export function App() {
  const app = useApp();
  useEffect(() => { app.init(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = document.documentElement;
    el.classList.toggle('light', app.settings.theme === 'light');
    el.classList.toggle('cb', app.settings.colorblind);
  }, [app.settings.theme, app.settings.colorblind]);
  if (!app.ready) return <div style={{ padding: 20 }}>Loading RangeLab…</div>;
  const screen = app.screen === 'workspace' && !app.session ? 'dashboard' : app.screen;
  return (
    <div className="app">
      <nav className="nav" aria-label="Main">
        <div className="brand">RangeLab NLHE<small>Off-table range study</small></div>
        {NAV.map(([s, label]) => (
          <button key={s} className={screen === s ? 'active' : ''} disabled={s === 'workspace' && !app.session} onClick={() => app.go(s)}>{label}</button>
        ))}
        <div className="disclaimer">Study tool only. Not for use during live play. Presets are illustrative, not GTO.</div>
      </nav>
      <main className={`main ${screen === 'workspace' ? 'ws-main' : ''}`}>
        {app.storageError && <div className="notice error" style={{ marginBottom: 8 }}>Browser storage (IndexedDB) is unavailable here, so nothing you do will be saved after this page closes. Use Settings → Export full backup to keep your work.</div>}
        {screen === 'dashboard' && <Dashboard />}
        {screen === 'workspace' && <Workspace />}
        {screen === 'library' && <RangeLibrary />}
        {screen === 'equity' && <EquityCalc />}
        {screen === 'profiles' && <Profiles />}
        {screen === 'solver' && <Solver />}
        {screen === 'flops' && <FlopStudy />}
        {screen === 'training' && <Training />}
        {screen === 'settings' && <SettingsScreen />}
      </main>
      {app.toast && <div className="toast" role="status">{app.toast}</div>}
      <DialogHost />
    </div>
  );
}
