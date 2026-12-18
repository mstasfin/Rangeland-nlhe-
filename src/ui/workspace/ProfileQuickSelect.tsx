import { useState } from 'react';
import { useApp } from '../../store/app';
import type { TableSize } from '../../engine/game';
import { NUM_COMBOS } from '../../engine/combos';
import { rangeToNotation } from '../../engine/parser';
import { PROFILE_RANGE_LABEL, profileRange, profileRangeWidth, type ProfileRangeKind } from '../../engine/profileRanges';
import { Tip } from '../common';

type Mode = 'replace' | 'add' | 'keep' | 'remove';
const MODE_LABEL: Record<Mode, string> = { replace: 'Replace', add: 'Add', keep: 'Keep only', remove: 'Remove' };

/** Quick select in the range editor: one chip per opponent profile (live from the Opponent profiles tab). */
export function ProfileQuickSelect({ pos, tableSize, seatProfileId, draft, brush, onApply }: {
  pos: string; tableSize: TableSize; seatProfileId?: string; draft: Float64Array; brush: number; onApply: (w: Float64Array) => void;
}) {
  const app = useApp();
  const [kind, setKind] = useState<ProfileRangeKind>('vpip');
  const [mode, setMode] = useState<Mode>('replace');
  const apply = (r: Float64Array) => {
    const w = new Float64Array(NUM_COMBOS);
    for (let i = 0; i < NUM_COMBOS; i++) {
      const hit = r[i] > 0;
      w[i] = mode === 'replace' ? (hit ? brush : 0)
        : mode === 'add' ? (hit ? Math.max(draft[i], brush) : draft[i])
        : mode === 'keep' ? (hit ? draft[i] : 0)
        : hit ? 0 : draft[i];
    }
    onApply(w);
  };
  const profiles = [...app.profiles].sort((a, b) => Number(b.id === seatProfileId) - Number(a.id === seatProfileId));
  return (
    <div className="pqs" data-testid="profile-quick-select">
      <div className="row">
        <b className="small">Quick select by player profile</b>
        <select className="small" value={kind} onChange={(e) => setKind(e.target.value as ProfileRangeKind)} aria-label="Profile range type">
          {(Object.keys(PROFILE_RANGE_LABEL) as ProfileRangeKind[]).map((k) => <option key={k} value={k}>{PROFILE_RANGE_LABEL[k]}</option>)}
        </select>
        {(Object.keys(MODE_LABEL) as Mode[]).map((m) => (
          <button key={m} className={`small ${mode === m ? 'primary' : ''}`} aria-pressed={mode === m} onClick={() => setMode(m)}>{MODE_LABEL[m]}</button>
        ))}
        <button className="small link" onClick={() => app.set({ screen: 'profiles' })} title="Create, edit or delete profiles; the chips here follow every change">Manage profiles →</button>
        <Tip text={`Each chip is the range a player of that profile ${kind === 'vpip' ? 'plays (VPIP)' : kind === 'open' ? 'opens (PFR)' : '3-bets'} from ${pos}: the profile's stat scaled by how loose ${pos} is compared with the table average, taken from the top of the hand ranking. The chips are read live from the Opponent profiles tab, so new, edited and deleted profiles show up here at once. Illustrative, not measured population data.`} />
      </div>
      <div className="row pqs-chips">
        {profiles.map((p) => {
          const width = profileRangeWidth(p, kind, tableSize, pos);
          return (
            <button key={p.id} className={`small chip ${p.id === seatProfileId ? 'seat' : ''}`} onClick={() => apply(profileRange(p, kind, tableSize, pos))}
              title={`${p.name}: ${PROFILE_RANGE_LABEL[kind]} from ${pos} ≈ ${(width * 100).toFixed(1)}% — ${rangeToNotation(profileRange(p, kind, tableSize, pos))}`}>
              {p.name}{p.id === seatProfileId ? ` (${pos}'s profile)` : ''} <span className="mono muted">{(width * 100).toFixed(0)}%</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
