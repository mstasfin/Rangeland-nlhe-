import { STAT_KEYS, STAT_LABELS, TENDENCY_KEYS, TENDENCY_LABELS, stat, type PlayerProfile, type StatKey, type TendencyKey } from '../../engine/profiles';

const PREFLOP: StatKey[] = ['vpip', 'pfr', 'threeBet', 'limp', 'coldCall', 'squeeze'];
const POSTFLOP: StatKey[] = STAT_KEYS.filter((k) => !PREFLOP.includes(k));
const TIPS: Partial<Record<StatKey | TendencyKey, string>> = {
  vpip: 'Voluntarily put money in the pot: how many hands they play',
  pfr: 'Preflop raise: how many hands they open or raise — the width of their opening range',
  threeBet: 'How often they re-raise an open',
  limp: 'How often they open-limp',
  coldCall: 'How often they flat an open',
  squeeze: 'How often they 3-bet after an open and a call',
  foldToCbet: 'How often they fold to a flop c-bet',
  calling: 'Calls too much (high) or folds too much (low)',
  slowplay: 'How often they slow-play / trap strong hands',
  stackCommitment: 'How easily they put all their chips in',
  sizingSensitivity: 'How much their calling depends on your bet size',
};

/** Edits a what-if copy of a profile: every stat and tendency, with the changes from the original marked. */
export function OpponentTuner({ profile, original, onChange }: { profile: PlayerProfile; original: PlayerProfile | null; onChange: (p: PlayerProfile) => void }) {
  const setStat = (k: StatKey, v: number) => {
    const e = profile.stats[k];
    const d = v - e.base;
    onChange({ ...profile, stats: { ...profile.stats, [k]: { low: Math.max(0, +(e.low + d).toFixed(3)), base: v, high: Math.min(1, +(e.high + d).toFixed(3)) } } });
  };
  const setTend = (k: TendencyKey, v: number) => onChange({ ...profile, tendencies: { ...profile.tendencies, [k]: v } });
  const row = (key: string, label: string, v: number, orig: number | null, set: (v: number) => void, tendency: boolean) => (
    <label key={key} className={`ot-row ${orig !== null && Math.abs(orig - v) > 1e-6 ? 'changed' : ''}`} title={TIPS[key as StatKey] ?? ''}>
      <span className="ot-lbl">{label}</span>
      <input type="range" min={0} max={1} step={0.01} value={v} onChange={(e) => set(Number(e.target.value))} aria-label={`Opponent ${label}`} />
      <b className="mono">{Math.round(v * 100)}{tendency ? '' : '%'}</b>
      {orig !== null && Math.abs(orig - v) > 1e-6 && <span className="mono muted ot-was" title="Value in the selected profile">was {Math.round(orig * 100)}</span>}
    </label>
  );
  return (
    <div className="ot" data-testid="opponent-tuner">
      <div className="ot-col"><div className="ot-h">Preflop stats</div>{PREFLOP.map((k) => row(k, STAT_LABELS[k], stat(profile, k), original ? stat(original, k) : null, (v) => setStat(k, v), false))}</div>
      <div className="ot-col"><div className="ot-h">Postflop stats</div>{POSTFLOP.map((k) => row(k, STAT_LABELS[k], stat(profile, k), original ? stat(original, k) : null, (v) => setStat(k, v), false))}</div>
      <div className="ot-col"><div className="ot-h">Tendencies <span className="muted">(0–100, 50 = neutral)</span></div>{TENDENCY_KEYS.map((k) => row(k, TENDENCY_LABELS[k], profile.tendencies[k] ?? 0.5, original ? original.tendencies[k] ?? 0.5 : null, (v) => setTend(k, v), true))}</div>
    </div>
  );
}
