/**
 * Training engine: exercise generation, grading and spaced repetition.
 *
 * Every reference answer is computed by the engine (exact combinatorics,
 * evaluator, bucket classifier). Range-painting exercises compare against an
 * ILLUSTRATIVE baseline, a user preset or an imported solver range — the
 * source is always shown with the result.
 */
import { Card, cardToPretty, cardsToPretty, RANK_CHARS, parseCards } from './cards';
import { CLASS_COMBOS, CLASS_NAMES, COMBO_HI, COMBO_LO, NUM_COMBOS, comboToPretty } from './combos';
import { mulberry32, computeEquity } from './equity';
import { possibleMask } from './range';
import { parseRange } from './parser';
import { boardContext, describeCombo, MADE_TAG_LABELS, DRAW_TAG_LABELS } from './handinfo';
import { classifyRange, Bucket, BUCKETS, BUCKET_LONG } from './buckets';
import { categoryCounts, CATEGORY_KEY_LABELS, MadeCategoryKey } from './blockers';
import { classifyRunoutCard } from './board';
import { compareRanges } from './compare';

export type Difficulty = 'beginner' | 'intermediate' | 'advanced' | 'expert' | 'god';
export const DIFFICULTIES: Difficulty[] = ['beginner', 'intermediate', 'advanced', 'expert', 'god'];
export type ExerciseType = 'comboCount' | 'blockerCount' | 'bucket' | 'handCategory' | 'rangeAssign' | 'equityEstimate' | 'riverValueBluff' | 'runoutClass';
export const EXERCISE_LABELS: Record<ExerciseType, string> = {
  comboCount: 'Count exact combinations', blockerCount: 'Blockers: remaining combos', bucket: 'Six-bucket classification',
  handCategory: 'Identify made hands & draws', rangeAssign: 'Paint a range from memory', equityEstimate: 'Estimate equity vs a range',
  riverValueBluff: 'River value vs bluff combos', runoutClass: 'Classify the turn card',
};

export interface Exercise {
  id: string;
  type: ExerciseType;
  difficulty: Difficulty;
  prompt: string;
  board: Card[];
  hero: Card[];
  /** numeric answer, choice index or painted range */
  answerKind: 'number' | 'choice' | 'range';
  choices?: string[];
  expectedNumber?: number;
  tolerance?: number;
  expectedChoice?: number;
  referenceNotation?: string;
  referenceSource?: string;
  /** range shown to the user (e.g. villain range for river exercises) */
  contextNotation?: string;
  explanation: string[];
  skill: string;
}

export interface Grade { score: number; correct: boolean; feedback: string[]; mistakes: string[] }

const uid = () => Math.random().toString(36).slice(2, 10);

function dealCards(rng: () => number, n: number, exclude: Card[] = []): Card[] {
  const used = new Set(exclude);
  const out: Card[] = [];
  while (out.length < n) {
    const c = Math.floor(rng() * 52);
    if (!used.has(c)) { used.add(c); out.push(c); }
  }
  return out;
}
const pick = <T,>(rng: () => number, xs: T[]): T => xs[Math.floor(rng() * xs.length)];

const VILLAIN_RANGES = [
  'TT+,AQs+,AKo,KQs,99:0.5,AJs:0.5',
  '22+,A2s+,K9s+,QTs+,JTs,T9s,98s,87s,AJo+,KQo',
  '55-JJ,A9s-AQs,KTs+,QTs+,JTs,T9s,98s,87s,76s,AJo-AQo,KQo',
  '22+,A2s+,K2s+,Q6s+,J7s+,T7s+,97s+,86s+,75s+,65s,54s,A2o+,K9o+,Q9o+,J9o+,T9o',
];

export function generateExercise(type: ExerciseType, difficulty: Difficulty, seed = Date.now(), presets: { name: string; notation: string; source: string }[] = []): Exercise {
  const rng = mulberry32(seed);
  const d = DIFFICULTIES.indexOf(difficulty);
  const base = { id: uid(), type, difficulty, skill: `${type}:${difficulty}` };
  switch (type) {
    case 'comboCount': {
      const notation = d >= 3 ? pick(rng, ['AK,AQs', 'QQ+,AKs', 'KQ,KJs', 'JJ-99,AJs', 'T9s,98s,ATo']) : pick(rng, CLASS_NAMES);
      const board = d >= 2 ? dealCards(rng, 3 + (d >= 4 ? 1 : 0)) : [];
      const hero = d >= 1 ? dealCards(rng, 2, board) : [];
      const w = parseRange(notation);
      const mask = possibleMask([...board, ...hero]);
      let n = 0;
      for (let i = 0; i < NUM_COMBOS; i++) if (w[i] > 0 && mask[i]) n++;
      return {
        ...base, board, hero, answerKind: 'number', expectedNumber: n, tolerance: 0,
        prompt: `How many combinations of ${notation} are possible${hero.length ? ` given hero ${cardsToPretty(hero)}` : ''}${board.length ? ` and board ${cardsToPretty(board)}` : ''}?`,
        explanation: [
          `Unblocked: ${CLASS_NAMES.filter((c) => CLASS_COMBOS[CLASS_NAMES.indexOf(c)].some((id) => w[id] > 0)).map((c) => `${c} = ${CLASS_COMBOS[CLASS_NAMES.indexOf(c)].length}`).join(', ')}.`,
          'Pairs: 6 combos, suited: 4, offsuit: 12. Each known card of a rank reduces the available suits.',
          `Answer: ${n} combinations remain after removing every combo that contains a known card.`,
        ],
      };
    }
    case 'blockerCount': {
      const keys: MadeCategoryKey[] = ['twoCardFlush', 'set', 'straight', 'twoPair'];
      for (let tries = 0; tries < 200; tries++) {
        const key = pick(rng, keys);
        const board = key === 'twoCardFlush' ? flushBoard(rng, d >= 3 ? 5 : 3) : dealCards(rng, d >= 3 ? 5 : d >= 1 ? 4 : 3);
        const hero = dealCards(rng, 2, board);
        const [cc] = categoryCounts(board, hero, [], null, [key]);
        if (cc.theoretical === 0) continue;
        if (d >= 1 && cc.blockedByHero === 0 && rng() < 0.7) continue;
        return {
          ...base, board, hero, answerKind: 'number', expectedNumber: cc.remaining, tolerance: 0,
          prompt: `Board ${cardsToPretty(board)}, hero ${cardsToPretty(hero)}. How many opponent combos make ${CATEGORY_KEY_LABELS[key].toLowerCase()} (before any range restriction)?`,
          explanation: [`Without hero's cards: ${cc.theoretical} combos.`, `Hero's cards remove ${cc.blockedByHero}.`, `Remaining: ${cc.remaining}.`],
        };
      }
      return generateExercise('comboCount', difficulty, seed + 1, presets);
    }
    case 'bucket':
    case 'handCategory': {
      for (let tries = 0; tries < 100; tries++) {
        const board = dealCards(rng, d >= 3 ? 5 : d >= 2 ? 4 : 3);
        const hero = dealCards(rng, 2, board);
        const ctx = boardContext(board);
        const id = findCombo(hero);
        const info = describeCombo(ctx, id);
        if (type === 'handCategory') {
          const truth = info.label + (info.draws.length ? ` + ${info.draws.map((x) => DRAW_TAG_LABELS[x]).join(', ')}` : '');
          const distract = new Set<string>([truth]);
          const pool = ['Top pair, top kicker', 'Middle pair', 'Bottom pair', 'Overpair', 'Two pair', 'Set', 'Straight', 'Flush', 'Ace high', 'No made hand', 'Underpair', 'Top pair, weak kicker', 'Middle pair + Non-nut flush draw', 'No made hand + Open-ended straight draw', 'No made hand + Gutshot', 'Ace high + Nut flush draw'];
          while (distract.size < 4) distract.add(pick(rng, pool));
          const choices = shuffle(rng, [...distract]);
          return {
            ...base, board, hero, answerKind: 'choice', choices, expectedChoice: choices.indexOf(truth),
            prompt: `Board ${cardsToPretty(board)}. What does ${cardsToPretty(hero)} have?`,
            explanation: [`${truth}. Tags: ${[...info.made.map((m) => MADE_TAG_LABELS[m]), ...info.draws.map((x) => DRAW_TAG_LABELS[x])].join(', ')}.`, `Exact outs to a straight or better: ${info.strongOuts}.`],
          };
        }
        const spr = pick(rng, [1.5, 4, 10]);
        const villain = d >= 2 ? pick(rng, VILLAIN_RANGES) : null;
        const assign = classifyRange(null, { board, spr, counterRange: villain ? parseRange(villain) : null });
        const a = assign[id];
        if (!a) continue;
        const choices = BUCKETS.map((b) => BUCKET_LONG[b]);
        return {
          ...base, board, hero, answerKind: 'choice', choices, expectedChoice: BUCKETS.indexOf(a.bucket), contextNotation: villain ?? undefined,
          prompt: `Board ${cardsToPretty(board)}, SPR ${spr}. Classify ${cardsToPretty(hero)} into one bucket${villain ? ' against the shown opponent range' : ' (vs a random hand)'}.`,
          explanation: [a.reason, 'Bucket rules are RangeLab study heuristics (editable in Settings), not solver output.'],
        };
      }
      return generateExercise('comboCount', difficulty, seed + 1, presets);
    }
    case 'rangeAssign': {
      const pool = presets.length ? presets : [{ name: 'Illustrative 8-max CO RFI', notation: '22+,A2s+,K8s+,Q9s+,J9s+,T8s+,97s+,86s+,76s,65s,ATo+,KJo+,QJo', source: 'illustrative' }];
      const p = pick(rng, pool);
      return {
        ...base, board: [], hero: [], answerKind: 'range', referenceNotation: p.notation, referenceSource: p.source,
        prompt: `Paint the range "${p.name}" from memory, then submit.`,
        explanation: [`Reference (${p.source}): ${p.notation}`],
      };
    }
    case 'equityEstimate': {
      const villain = pick(rng, VILLAIN_RANGES);
      const board = dealCards(rng, d >= 2 ? 5 : 4);
      const hero = dealCards(rng, 2, board);
      const r = computeEquity({ board, players: [{ kind: 'hand', cards: hero as [Card, Card] }, { kind: 'range', weights: parseRange(villain) }], method: 'exact' });
      return {
        ...base, board, hero, answerKind: 'number', expectedNumber: Math.round(r.equity[0] * 1000) / 10, tolerance: [10, 8, 6, 4, 2][d],
        contextNotation: villain,
        prompt: `Board ${cardsToPretty(board)}. Estimate the equity (%) of ${cardsToPretty(hero)} against the shown range. Tolerance ±${[10, 8, 6, 4, 2][d]}%.`,
        explanation: [`Exact enumeration: ${(r.equity[0] * 100).toFixed(1)}% (win ${(r.win[0] * 100).toFixed(1)}%, tie ${(r.tie[0] * 100).toFixed(1)}%).`],
      };
    }
    case 'riverValueBluff': {
      const villain = pick(rng, VILLAIN_RANGES);
      const board = dealCards(rng, 5);
      const hero = dealCards(rng, 2, board);
      const ctx = boardContext(board);
      const w = parseRange(villain);
      const mask = possibleMask([...board, ...hero]);
      const hs = ctx.scores[findCombo(hero)];
      let beat = 0;
      for (let i = 0; i < NUM_COMBOS; i++) if (w[i] > 0 && mask[i] && ctx.scores[i] > hs) beat += w[i];
      return {
        ...base, board, hero, answerKind: 'number', expectedNumber: Math.round(beat * 100) / 100, tolerance: d >= 3 ? 0.5 : 2,
        contextNotation: villain,
        prompt: `River ${cardsToPretty(board)}. Hero ${cardsToPretty(hero)}. How many (weighted) combos of the shown range beat hero?`,
        explanation: [`Exact count with card removal: ${beat.toFixed(2)} weighted combos beat hero.`],
      };
    }
    case 'runoutClass': {
      const flop = dealCards(rng, 3);
      const turn = dealCards(rng, 1, flop)[0];
      const cls = classifyRunoutCard(flop, turn);
      const opts = ['blank', 'overcard', 'board-pairing', 'flush-completing', 'straight-completing', 'flush-draw-creating'];
      const truth = cls.tags.find((t) => opts.includes(t)) ?? 'blank';
      return {
        ...base, board: [...flop, turn], hero: [], answerKind: 'choice', choices: opts, expectedChoice: opts.indexOf(truth),
        prompt: `Flop ${cardsToPretty(flop)}, turn ${cardToPretty(turn)}. Which category best describes the turn? (first applicable in list order)`,
        explanation: [`All tags: ${cls.tags.join(', ')}.`, ...cls.notes],
      };
    }
  }
}

function flushBoard(rng: () => number, n: number): Card[] {
  const suit = Math.floor(rng() * 4);
  const ranks = shuffle(rng, Array.from({ length: 13 }, (_, i) => i)).slice(0, 3);
  const cards = ranks.map((r) => r * 4 + suit);
  return [...cards, ...dealCards(rng, n - 3, cards)];
}

function shuffle<T>(rng: () => number, xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function findCombo(hand: Card[]): number {
  for (let i = 0; i < NUM_COMBOS; i++) if ((COMBO_HI[i] === hand[0] && COMBO_LO[i] === hand[1]) || (COMBO_HI[i] === hand[1] && COMBO_LO[i] === hand[0])) return i;
  return -1;
}

export function gradeExercise(ex: Exercise, answer: number | Float64Array): Grade {
  if (ex.answerKind === 'number') {
    const v = answer as number;
    const diff = Math.abs(v - ex.expectedNumber!);
    const tol = ex.tolerance ?? 0;
    const correct = diff <= tol + 1e-9;
    const score = correct ? 1 : Math.max(0, 1 - diff / Math.max(1, Math.abs(ex.expectedNumber!)));
    return { score, correct, feedback: [`Your answer: ${v}. Reference: ${ex.expectedNumber}${tol ? ` (±${tol})` : ''}.`, ...ex.explanation], mistakes: correct ? [] : [ex.skill] };
  }
  if (ex.answerKind === 'choice') {
    const i = answer as number;
    const correct = i === ex.expectedChoice;
    return { score: correct ? 1 : 0, correct, feedback: [`Reference: ${ex.choices![ex.expectedChoice!]}.`, ...ex.explanation], mistakes: correct ? [] : [ex.skill] };
  }
  const pred = answer as Float64Array;
  const ref = parseRange(ex.referenceNotation!);
  const rep = compareRanges(pred, ref, null, { tolerance: 0.3 });
  const missing = rep.eliminated.length, excess = rep.excess.length;
  const classMiss = rep.classDiffs.filter((c) => c.diff < 0).slice(0, 8).map((c) => c.name);
  const classExtra = rep.classDiffs.filter((c) => c.diff > 0).slice(0, 8).map((c) => c.name);
  const correct = rep.similarity >= 0.9;
  return {
    score: rep.similarity, correct,
    feedback: [
      `Accuracy (weighted overlap Σmin/Σmax): ${(rep.similarity * 100).toFixed(1)}%.`,
      `You painted ${rep.predictedWeight.toFixed(1)} weighted combos; reference has ${rep.referenceWeight.toFixed(1)} (source: ${ex.referenceSource}).`,
      `Missing combos: ${missing}${classMiss.length ? ` (largest gaps: ${classMiss.join(', ')})` : ''}.`,
      `Excess combos: ${excess}${classExtra.length ? ` (largest extras: ${classExtra.join(', ')})` : ''}.`,
      `Weighting errors (>30% off): ${rep.overestimated.length + rep.underestimated.length}.`,
    ],
    mistakes: correct ? [] : [ex.skill],
  };
}

// ---------------------------------------------------------------------------
// Spaced repetition (Leitner boxes per skill)
// ---------------------------------------------------------------------------
export interface SkillState { skill: string; box: number; due: number; attempts: number; correct: number; lastScore: number }
export const BOX_INTERVALS_MS = [0, 10 * 60e3, 24 * 3600e3, 3 * 24 * 3600e3, 7 * 24 * 3600e3, 21 * 24 * 3600e3];

export function updateSkill(prev: SkillState | undefined, skill: string, grade: Grade, now = Date.now()): SkillState {
  const s = prev ?? { skill, box: 1, due: now, attempts: 0, correct: 0, lastScore: 0 };
  const box = grade.correct ? Math.min(5, s.box + 1) : 1;
  return { skill, box, due: now + BOX_INTERVALS_MS[box], attempts: s.attempts + 1, correct: s.correct + (grade.correct ? 1 : 0), lastScore: grade.score };
}

/** Pick the next skill: overdue first, then lowest box, then worst accuracy. */
export function nextSkill(states: SkillState[], candidates: string[], now = Date.now()): string {
  const st = new Map(states.map((s) => [s.skill, s]));
  const scored = candidates.map((c) => {
    const s = st.get(c);
    if (!s) return { c, k: -1 };
    const overdue = s.due <= now ? 0 : 1;
    return { c, k: overdue * 100 + s.box * 10 + (s.attempts ? s.correct / s.attempts : 0) };
  });
  scored.sort((a, b) => a.k - b.k);
  return scored[0].c;
}

export interface TrainingAttempt {
  id: string;
  type: ExerciseType;
  difficulty: Difficulty;
  skill: string;
  prompt: string;
  score: number;
  correct: boolean;
  at: number;
  feedback: string[];
}

export const RANK_TEXT = RANK_CHARS;
export { comboToPretty, parseCards };
export type { Bucket };
