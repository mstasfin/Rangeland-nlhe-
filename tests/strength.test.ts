import { describe, it, expect } from 'vitest';
import { parseCards } from '../src/engine/cards';
import { comboId, NUM_COMBOS } from '../src/engine/combos';
import { strengthAll, MADE_CATS, DRAW_CATS } from '../src/engine/strength';

const info = (hand: string, board: string) => {
  const [a, b] = parseCards(hand);
  const s = strengthAll(parseCards(board))!;
  const i = comboId(a, b);
  return { made: MADE_CATS[s.made[i]].key, draws: DRAW_CATS.filter((_, k) => s.draws[i] & (1 << k)).map((d) => d.key) };
};

describe('hand-strength breakdown', () => {
  it('made-hand categories on Kh9c4d', () => {
    const b = 'Kh9c4d';
    expect(info('KsKd', b).made).toBe('set');
    expect(info('Ks9d', b).made).toBe('twoPair');
    expect(info('AsAd', b).made).toBe('overpair');
    expect(info('AsKd', b).made).toBe('topPair');
    expect(info('QsQd', b).made).toBe('ppBelowTop');
    expect(info('As9d', b).made).toBe('secondPair');
    expect(info('7s7d', b).made).toBe('ppBelow2nd');
    expect(info('As4s', b).made).toBe('thirdPair');
    expect(info('2s2d', b).made).toBe('ppBelow3rd');
    expect(info('AsQd', b).made).toBe('aceHigh');
    expect(info('QsJd', b).made).toBe('noMade');
  });
  it('made hands on paired / turn / river boards', () => {
    expect(info('Ks2d', 'KhKc4d').made).toBe('trips');
    expect(info('4s4h', 'KhKc4d').made).toBe('fullHouse');
    expect(info('As3d', 'Kh9c4d2s5c').made).toBe('straight');
    expect(info('As2h', 'Kh9c4d7s').made).toBe('aceHigh');
    expect(info('3s3h', 'Kh9c4d7s').made).toBe('weakPair'); // below the 4th board rank
    expect(info('Ah2h', 'Kh9h4hTc').made).toBe('flush');
  });
  it('draws: flush draws, straight draws (1 and 2 cards), backdoors, overcards, combo draws', () => {
    expect(info('Ah5h', 'Kh9h4d').draws).toEqual(expect.arrayContaining(['fd2']));
    expect(info('Ah5c', 'Kh9h4h').draws).toContain('fd1');
    expect(info('Jc8d', 'Th9c2s').draws).toContain('oesd2');
    expect(info('Ac8d', 'Th9c7s').draws).toContain('oesd1'); // 8 + board 7-9-T: open-ended with one card
    expect(info('QcJd', 'Kh9c4d').draws).toContain('gut2'); // needs a T for K-Q-J-T-9
    expect(info('Jh8h', 'Th9h2s').draws).toEqual(expect.arrayContaining(['fd2', 'oesd2', 'combo']));
    expect(info('AsQd', '9h7c4d').draws).toContain('over');
    expect(info('AhKh', '9h7c4d').draws).toEqual(expect.arrayContaining(['bdfd2', 'over']));
    expect(info('Ah5c', '9h7h4d').draws).toContain('bdfd1');
    expect(info('Ah5c', 'Kh9h4d2c5h').draws).toEqual([]); // no draws on the river
  });
  it('made categories cover every possible combo exactly once', () => {
    for (const board of ['Kh9c4d', 'AsAdAc', '5h6h7h8c', 'Kh9c4d2s5c']) {
      const s = strengthAll(parseCards(board))!;
      let n = 0;
      for (let i = 0; i < NUM_COMBOS; i++) if (s.made[i] >= 0) n++;
      const bl = parseCards(board).length;
      expect(n).toBe(((52 - bl) * (51 - bl)) / 2);
    }
  });
});
