import { createContext, useContext } from 'react';
import type { HandSession, ReplayResult, Snapshot, HandEvent, ReplayOptions } from '../../engine/session';
import type { BucketAssignment } from '../../engine/buckets';
import type { PlayerProfile } from '../../engine/profiles';

export interface EquityOverlay { key: string; values: Float64Array; label: string; /** inputs signature (auto overlay): recomputed when it no longer matches */ sig?: string }

export interface WSCtx {
  session: HandSession;
  rep: ReplayResult;
  snaps: Snapshot[];
  idx: number;              // resolved snapshot index
  snap: Snapshot;
  atEnd: boolean;
  pos: string;              // viewed position
  /** player to act next at this step, or null */
  toAct: string | null;
  weights: Float64Array;    // raw weights of pos at snap
  mask: Uint8Array;         // possible combos for pos
  baseMask: Uint8Array;     // board + dead only
  assignments: (BucketAssignment | null)[] | null;
  actionFactor: Float64Array | null;
  filterMatch: Uint8Array | null;
  equity: EquityOverlay | null;
  setEquity: (e: EquityOverlay | null) => void;
  profiles: Record<string, PlayerProfile>;
  opts: ReplayOptions;
  insertEvent: (ev: HandEvent) => void;
  /** insert several events after the cursor, in order */
  insertEvents: (evs: HandEvent[]) => void;
  replaceEvent: (id: string, ev: HandEvent) => void;
  replaceBoards: (updates: { id: string; cards: number[] }[]) => void;
  removeEvent: (id: string) => void;
  truncateFrom: (eventIndex: number) => void;
}

export const WS = createContext<WSCtx | null>(null);
export function useWS(): WSCtx {
  const c = useContext(WS);
  if (!c) throw new Error('Workspace context missing');
  return c;
}
