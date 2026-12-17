/**
 * Opponent profiles.
 *
 * Templates below are ARCHETYPE DEFINITIONS used as editable starting points.
 * They are not measured population statistics for any casino. Every stat has
 * low / baseline / high estimates and an optional observed sample size, so
 * uncertainty is explicit.
 */

export const STAT_KEYS = [
  'vpip', 'pfr', 'threeBet', 'limp', 'coldCall', 'squeeze',
  'flopCbet', 'turnCbet', 'riverBet', 'checkRaise', 'donk', 'foldToCbet',
] as const;
export type StatKey = (typeof STAT_KEYS)[number];

export const TENDENCY_KEYS = [
  'calling', 'slowplay', 'drawAggression', 'bluffing', 'thinValue', 'riverBluff', 'overbet', 'stackCommitment', 'sizingSensitivity',
] as const;
export type TendencyKey = (typeof TENDENCY_KEYS)[number];

export const STAT_LABELS: Record<StatKey, string> = {
  vpip: 'VPIP', pfr: 'PFR', threeBet: '3-bet', limp: 'Limp', coldCall: 'Cold call', squeeze: 'Squeeze',
  flopCbet: 'Flop c-bet', turnCbet: 'Turn c-bet', riverBet: 'River bet', checkRaise: 'Check-raise', donk: 'Donk bet', foldToCbet: 'Fold to c-bet',
};
export const TENDENCY_LABELS: Record<TendencyKey, string> = {
  calling: 'Calling tendency', slowplay: 'Slow-playing', drawAggression: 'Draw aggression', bluffing: 'Bluffing tendency',
  thinValue: 'Thin value betting', riverBluff: 'River bluffing', overbet: 'Overbetting', stackCommitment: 'Stack commitment',
  sizingSensitivity: 'Sensitivity to bet sizing',
};

export interface Estimate { low: number; base: number; high: number }
export interface PlayerProfile {
  id: string;
  name: string;
  archetype: string;
  source: 'template' | 'user';
  /** frequencies in [0,1] */
  stats: Record<StatKey, Estimate>;
  /** tendencies in [0,1]; 0.5 = neutral */
  tendencies: Record<TendencyKey, number>;
  /** hands observed (0 = no data; estimates are pure assumptions) */
  sampleHands: number;
  notes: string;
}

const est = (base: number, spread = 0.06): Estimate => ({
  low: Math.max(0, +(base - spread).toFixed(3)), base, high: Math.min(1, +(base + spread).toFixed(3)),
});

type Tmpl = [string, string, number[], number[]];
// stats: vpip pfr 3b limp cc sqz fcb tcb rb xr donk ftc  | tendencies: call slow drawAgg bluff thin rivBluff over commit sizing
const TEMPLATES: Tmpl[] = [
  ['unknown', 'Unknown', [0.28, 0.14, 0.05, 0.1, 0.1, 0.03, 0.55, 0.45, 0.35, 0.08, 0.04, 0.45], [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.3, 0.5, 0.5]],
  ['nit', 'Nit', [0.13, 0.1, 0.03, 0.03, 0.04, 0.01, 0.6, 0.4, 0.25, 0.05, 0.02, 0.55], [0.35, 0.4, 0.3, 0.2, 0.3, 0.15, 0.1, 0.3, 0.6]],
  ['tag', 'Tight aggressive', [0.2, 0.16, 0.06, 0.02, 0.05, 0.04, 0.62, 0.5, 0.4, 0.09, 0.03, 0.45], [0.45, 0.35, 0.6, 0.5, 0.55, 0.45, 0.3, 0.5, 0.55]],
  ['lag', 'Loose aggressive', [0.32, 0.25, 0.1, 0.03, 0.07, 0.07, 0.68, 0.58, 0.48, 0.12, 0.05, 0.38], [0.5, 0.3, 0.75, 0.7, 0.6, 0.65, 0.5, 0.55, 0.45]],
  ['looseP', 'Loose passive', [0.42, 0.08, 0.02, 0.3, 0.2, 0.01, 0.4, 0.3, 0.25, 0.05, 0.08, 0.3], [0.75, 0.5, 0.3, 0.25, 0.35, 0.2, 0.15, 0.6, 0.3]],
  ['station', 'Calling station', [0.5, 0.07, 0.02, 0.35, 0.25, 0.01, 0.35, 0.28, 0.22, 0.04, 0.06, 0.18], [0.9, 0.45, 0.25, 0.2, 0.3, 0.15, 0.1, 0.7, 0.15]],
  ['maniac', 'Maniac', [0.6, 0.4, 0.18, 0.05, 0.1, 0.12, 0.8, 0.7, 0.6, 0.18, 0.12, 0.25], [0.6, 0.2, 0.9, 0.9, 0.5, 0.85, 0.7, 0.8, 0.25]],
  ['trapper', 'Trapper', [0.24, 0.13, 0.04, 0.08, 0.1, 0.02, 0.45, 0.35, 0.35, 0.14, 0.03, 0.4], [0.55, 0.85, 0.4, 0.35, 0.45, 0.35, 0.25, 0.6, 0.45]],
  ['fitOrFold', 'Fit-or-fold', [0.3, 0.12, 0.04, 0.12, 0.12, 0.02, 0.5, 0.35, 0.28, 0.06, 0.04, 0.62], [0.3, 0.4, 0.4, 0.3, 0.4, 0.25, 0.2, 0.4, 0.7]],
  ['rec', 'Recreational player', [0.38, 0.12, 0.03, 0.2, 0.18, 0.02, 0.48, 0.38, 0.32, 0.06, 0.07, 0.35], [0.65, 0.5, 0.4, 0.35, 0.35, 0.3, 0.2, 0.6, 0.35]],
  ['reg', 'Competent regular', [0.23, 0.18, 0.07, 0.02, 0.06, 0.04, 0.58, 0.48, 0.4, 0.1, 0.03, 0.45], [0.5, 0.35, 0.55, 0.5, 0.6, 0.45, 0.35, 0.5, 0.5]],
  ['strongReg', 'Strong regular', [0.25, 0.2, 0.08, 0.02, 0.06, 0.05, 0.55, 0.5, 0.42, 0.11, 0.04, 0.43], [0.5, 0.4, 0.6, 0.55, 0.65, 0.5, 0.45, 0.5, 0.45]],
];

export function makeProfileFromTemplate(key: string, id = key): PlayerProfile {
  const t = TEMPLATES.find((x) => x[0] === key) ?? TEMPLATES[0];
  const stats = {} as Record<StatKey, Estimate>;
  STAT_KEYS.forEach((k, i) => (stats[k] = est(t[2][i])));
  const tendencies = {} as Record<TendencyKey, number>;
  TENDENCY_KEYS.forEach((k, i) => (tendencies[k] = t[3][i]));
  return {
    id, name: t[1], archetype: t[1], source: 'template', stats, tendencies, sampleHands: 0,
    notes: 'Archetype template (illustrative assumptions, not measured data). Edit to match your observations.',
  };
}

export const PROFILE_TEMPLATES = TEMPLATES.map((t) => ({ key: t[0], name: t[1] }));
export const builtinProfiles = (): PlayerProfile[] => TEMPLATES.map((t) => makeProfileFromTemplate(t[0], `tmpl-${t[0]}`));

export type EstimateLevel = 'low' | 'base' | 'high';
export function stat(p: PlayerProfile, k: StatKey, level: EstimateLevel = 'base'): number {
  return p.stats[k][level];
}

/** Rough confidence description from sample size. */
export function dataConfidence(p: PlayerProfile): { level: 'none' | 'very low' | 'low' | 'moderate' | 'reasonable'; message: string } {
  const n = p.sampleHands;
  if (n <= 0) return { level: 'none', message: 'No observed hands: every number is an assumption.' };
  if (n < 50) return { level: 'very low', message: `Only ${n} hands observed: stats are dominated by noise.` };
  if (n < 200) return { level: 'low', message: `${n} hands: VPIP/PFR are becoming informative; postflop stats are not.` };
  if (n < 1000) return { level: 'moderate', message: `${n} hands: preflop stats usable, postflop still uncertain.` };
  return { level: 'reasonable', message: `${n} hands observed.` };
}

export interface PlayerObservation {
  id: string;
  nickname: string;
  profileId: string;
  createdAt: number;
  text: string;
  tags: string[];
}
