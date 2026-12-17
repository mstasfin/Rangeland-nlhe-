/**
 * Session factories, including the clearly-labelled DEMO hand. Demo data can
 * be deleted at any time without affecting the application.
 */
import { parseCards } from './cards';
import { GameConfig, POSITIONS, SeatSetup, baseConfig } from './game';
import { HandSession, SCHEMA_VERSION, HandEvent } from './session';

export const uid = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function defaultSeats(config: GameConfig, heroPos: string, villains: string[], profileId = 'tmpl-unknown'): SeatSetup[] {
  return POSITIONS[config.tableSize].map((p) => ({
    position: p, name: p === heroPos ? 'Hero' : p, stack: config.defaultStack, isHero: p === heroPos,
    inHand: p === heroPos || villains.includes(p), profileId: p === heroPos ? 'tmpl-tag' : profileId,
  }));
}

export function newSession(config: GameConfig, heroPos = 'BTN', villains: string[] = ['BB'], name = 'New hand'): HandSession {
  const now = Date.now();
  return {
    schemaVersion: SCHEMA_VERSION, id: uid(), name, createdAt: now, updatedAt: now, config,
    seats: defaultSeats(config, heroPos, villains), heroCards: [], deadCards: [], mode: 'actual',
    lines: [{ id: 'main', name: 'Main line', events: [] }], activeLine: 'main', bucketOverrides: {}, startingRanges: {},
    level: 'base', notes: '', tags: [],
  };
}

let n = 0;
export const evId = () => `e${Date.now().toString(36)}${(n++).toString(36)}`;

/** DEMO: 9-handed $1/$2, BTN (hero) opens, BB calls, K♠8♠4♦ 2♥ Q♠. */
export function demoSession(): HandSession {
  const config = baseConfig({ id: 'demo', name: 'DEMO $1/$2 9-handed', tableSize: 9, smallBlind: 1, bigBlind: 2, defaultStack: 200, notes: 'Demo data — safe to delete.' });
  const s = newSession(config, 'BTN', ['BB'], 'DEMO: BTN vs BB, K♠8♠4♦ 2♥ Q♠');
  s.isDemo = true;
  s.heroCards = parseCards('AsQc');
  s.seats = s.seats.map((x) => (x.position === 'BB' ? { ...x, profileId: 'tmpl-rec', name: 'Villain (demo)' } : x));
  const ev: HandEvent[] = [
    { id: evId(), kind: 'action', position: 'BTN', type: 'raise', amount: 6 },
    { id: evId(), kind: 'action', position: 'BB', type: 'call' },
    { id: evId(), kind: 'board', cards: parseCards('Ks8s4d') },
    { id: evId(), kind: 'action', position: 'BB', type: 'check' },
    { id: evId(), kind: 'action', position: 'BTN', type: 'bet', amount: 4 },
    { id: evId(), kind: 'action', position: 'BB', type: 'call' },
    { id: evId(), kind: 'board', cards: parseCards('2h') },
    { id: evId(), kind: 'action', position: 'BB', type: 'check' },
    { id: evId(), kind: 'action', position: 'BTN', type: 'bet', amount: 15 },
    { id: evId(), kind: 'action', position: 'BB', type: 'call' },
    { id: evId(), kind: 'board', cards: parseCards('Qs') },
  ];
  s.lines[0].events = ev;
  s.notes = 'DEMO hand for exploring the app. All opponent assumptions are illustrative.';
  s.tags = ['demo'];
  return s;
}
