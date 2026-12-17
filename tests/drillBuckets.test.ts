import { describe, it, expect } from 'vitest';
import { parseCards } from '../src/engine/cards';
import { comboId } from '../src/engine/combos';
import { drillBucket, DRILL_PARENTS, DRILL_LEAVES, THICK_TYPES, CPFS_TIERS } from '../src/engine/drillBuckets';

const db = (hand: string, board: string) => {
  const [a, b] = parseCards(hand);
  const r = drillBucket(comboId(a, b), parseCards(board))!;
  return { parent: DRILL_PARENTS[r.parent], leaf: DRILL_LEAVES[r.leaf], thick: r.thick !== undefined ? THICK_TYPES[r.thick] : null, tier: r.tier ? CPFS_TIERS[r.tier.t] : null };
};

describe('Flop Drill sub-buckets (ported rules)', () => {
  it('Thick types on Kh9c4d (the drill guide examples)', () => {
    expect(db('KsQd', 'Kh9c4d')).toMatchObject({ parent: 'Thick value', thick: 'TP good kicker' });
    expect(db('AsKd', 'Kh9c4d')).toMatchObject({ parent: 'Thick value', thick: 'TPTK' });
    expect(db('AsAd', 'Kh9c4d')).toMatchObject({ parent: 'Thick value', thick: 'Overpair' });
    expect(db('Ks9d', 'Kh9c4d')).toMatchObject({ parent: 'Thick value', thick: 'Top two pair' });
    expect(db('Ks4s', 'Kh9c4d')).toMatchObject({ parent: 'Thick value', thick: 'Other two pair' });
  });
  it('other parents and sub-buckets', () => {
    expect(db('9s9d', 'Kh9c4d')).toMatchObject({ parent: 'CPFS', tier: 'Nut' });
    expect(db('Ks7d', 'Kh9c4d')).toMatchObject({ parent: 'Thin value', leaf: 'Top pair, weak kicker' });
    expect(db('QsJd', 'Kh9c4d')).toMatchObject({ parent: 'Draws', leaf: 'Draw: low (4–7 outs)' });
    expect(db('7c6s', 'Kh9c4d')).toMatchObject({ parent: 'Air', leaf: 'Give-up' });
    expect(db('AsTd', 'Kh9c4d')).toMatchObject({ parent: 'SDV', leaf: 'Plain high card' });
    expect(db('3s3d', 'Kh9c4d')).toMatchObject({ parent: 'SDV', leaf: 'Weak pair' });
    expect(db('Ah5h', 'Kh9h4d')).toMatchObject({ parent: 'Draws', leaf: 'Draw: medium (8–10 outs)' });
  });
  it('CPFS tiers on AdAhAsJs8c (drill guide example)', () => {
    expect(db('AcKd', 'AdAhAsJs8c')).toMatchObject({ parent: 'CPFS', tier: 'Nut' });
    expect(db('KsKd', 'AdAhAsJs8c')).toMatchObject({ parent: 'CPFS', tier: 'Strong' });
    expect(db('TsTd', 'AdAhAsJs8c')).toMatchObject({ parent: 'CPFS', tier: 'Vulnerable' });
  });
  it('returns null when a hole card is on the board', () => {
    const [a, b] = parseCards('KhQd');
    expect(drillBucket(comboId(a, b), parseCards('Kh9c4d'))).toBeNull();
  });
});
