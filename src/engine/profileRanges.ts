/**
 * Illustrative preflop ranges implied by an opponent profile at one seat:
 * the stat's width scaled by how loose that seat is relative to the table average,
 * filled from the top of the playability order. Same assumptions as the preflop model; NOT measured data.
 */
import type { TableSize } from './game';
import { RFI_BASE, topPercent } from './preflop';
import { stat, type PlayerProfile } from './profiles';
import type { Weights } from './range';

export type ProfileRangeKind = 'vpip' | 'open' | 'threeBet';
export const PROFILE_RANGE_LABEL: Record<ProfileRangeKind, string> = { vpip: 'Plays (VPIP)', open: 'Opens (PFR)', threeBet: '3-bets' };
const REF_PFR = 0.14;

/** how loose a seat plays relative to the table average (UTG < 1, BTN > 1) */
export function seatLooseness(tableSize: TableSize, position: string): number {
  const base = RFI_BASE[tableSize] ?? {};
  const vals = Object.values(base);
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0.2;
  if (position === 'BB') return 1.3; // closes the action: defends wide
  return (base[position] ?? avg) / avg;
}

export function profileRangeWidth(p: PlayerProfile, kind: ProfileRangeKind, tableSize: TableSize, position: string): number {
  const cap = (x: number) => Math.max(0.005, Math.min(1, x));
  // open: the seat's baseline open width, made k× more likely per hand for a PFR k× the average (saturating)
  const openW = () => 1 - Math.pow(1 - (position === 'BB' ? 0.12 : RFI_BASE[tableSize]?.[position] ?? 0.2), stat(p, 'pfr') / REF_PFR);
  if (kind === 'open') return cap(openW());
  const loose = seatLooseness(tableSize, position);
  // saturating scale: a seat k× looser than average plays 1 − (1 − stat)^k, so wide players never exceed 100%
  const scale = (x: number) => 1 - Math.pow(1 - Math.min(0.999, x), loose);
  if (kind === 'vpip') return cap(Math.max(scale(stat(p, 'vpip')), position === 'BB' ? 0 : openW()));
  return cap(scale(stat(p, 'threeBet')));
}

export function profileRange(p: PlayerProfile, kind: ProfileRangeKind, tableSize: TableSize, position: string): Weights {
  return topPercent(profileRangeWidth(p, kind, tableSize, position));
}
