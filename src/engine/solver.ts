/**
 * Solver import adapters (PioSOLVER-compatible text formats, CSV, JSON).
 *
 * No solver is bundled or contacted. These adapters only VALIDATE and
 * STORE data that you exported from a solver yourself. See
 * docs/SOLVER_INTEGRATION.md for the planned UPI bridge.
 */
import { NUM_COMBOS } from './combos';
import { parseCards, cardsToString } from './cards';
import { expandHandSpec, parseRange, RangeParseError } from './parser';
import { Weights, toSparse } from './range';

export interface SolverReference {
  id: string;
  name: string;
  source: string;           // e.g. "PioSOLVER 3 export"
  board: string;            // e.g. "Ks8s4d" or "" for preflop
  node: string;             // free-text node description, e.g. "BTN vs BB SRP, flop, BB check, BTN bet 33%"
  ranges: { position: string; weights: [number, number][] }[];
  actions: { name: string; freqs: [number, number][] }[];
  importedAt: number;
  warnings: string[];
}

export interface ImportResult { ok: boolean; reference?: SolverReference; errors: string[]; warnings: string[] }

const id = () => Math.random().toString(36).slice(2, 10);

/** Pio-style range string: "AA:1,AKs:0.5,AhKh:0.25" (also accepts every format the app parser does). */
export function importPioRange(text: string, meta: { name: string; position: string; board?: string; node?: string; source?: string }): ImportResult {
  try {
    const w = parseRange(text);
    return {
      ok: true, errors: [], warnings: [],
      reference: {
        id: id(), name: meta.name, source: meta.source ?? 'Pio range string', board: normalizeBoard(meta.board ?? ''), node: meta.node ?? '',
        ranges: [{ position: meta.position, weights: toSparse(w) }], actions: [], importedAt: Date.now(), warnings: [],
      },
    };
  } catch (e) {
    return { ok: false, errors: [(e as Error).message], warnings: [] };
  }
}

function normalizeBoard(b: string): string {
  if (!b.trim()) return '';
  return cardsToString(parseCards(b));
}

/**
 * CSV: first column = combo or hand class; other columns = numbers in [0,1].
 *   combo,weight                       -> a range
 *   combo,check,bet33,bet75            -> per-action frequencies (each row should sum to 1)
 *   combo,weight,check,bet            -> range + frequencies
 */
export function importSolverCSV(text: string, meta: { name: string; position: string; board?: string; node?: string; source?: string }): ImportResult {
  const errors: string[] = [], warnings: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (lines.length < 2) return { ok: false, errors: ['CSV needs a header row and at least one data row'], warnings };
  const header = lines[0].split(/[,;\t]/).map((h) => h.trim());
  const cols = header.slice(1);
  if (!cols.length) return { ok: false, errors: ['CSV needs at least one value column'], warnings };
  const weightCol = cols.findIndex((c) => /^(weight|range|freq|frequency)$/i.test(c));
  const actionCols = cols.map((c, i) => ({ c, i })).filter((x) => x.i !== weightCol);
  const weights = new Float64Array(NUM_COMBOS);
  const hasWeight = weightCol >= 0 || actionCols.length === 0;
  const acts = actionCols.map(() => new Float64Array(NUM_COMBOS).fill(NaN));
  let badSums = 0;
  for (let r = 1; r < lines.length; r++) {
    const parts = lines[r].split(/[,;\t]/).map((x) => x.trim());
    let combos: number[];
    try { combos = expandHandSpec(parts[0]); } catch (e) { errors.push(`Row ${r + 1}: ${(e as RangeParseError).message}`); continue; }
    const nums = parts.slice(1).map(Number);
    if (nums.some((x) => !Number.isFinite(x) || x < 0 || x > 1)) { errors.push(`Row ${r + 1}: values must be numbers between 0 and 1`); continue; }
    if (actionCols.length > 1) {
      const s = actionCols.reduce((acc, a) => acc + (nums[a.i] ?? 0), 0);
      if (Math.abs(s - 1) > 0.01) badSums++;
    }
    for (const c of combos) {
      if (weightCol >= 0) weights[c] = nums[weightCol];
      actionCols.forEach((a, k) => (acts[k][c] = nums[a.i]));
      if (!hasWeight) weights[c] = 1;
    }
  }
  if (badSums) warnings.push(`${badSums} row(s) have action frequencies that do not sum to 100% (±1%).`);
  if (errors.length) return { ok: false, errors, warnings };
  if (!hasWeight) warnings.push('No weight column: every listed combo is assumed to be in range with weight 1.');
  const actions = actionCols.map((a, k) => ({
    name: a.c,
    freqs: [...acts[k].entries()].filter(([, v]) => !Number.isNaN(v)) as [number, number][],
  }));
  return {
    ok: true, errors, warnings,
    reference: {
      id: id(), name: meta.name, source: meta.source ?? 'CSV import', board: normalizeBoard(meta.board ?? ''), node: meta.node ?? '',
      ranges: [{ position: meta.position, weights: toSparse(weights) }], actions, importedAt: Date.now(), warnings,
    },
  };
}

/**
 * JSON format "rangelab-solver-v1":
 * {
 *   "format": "rangelab-solver-v1", "name": "...", "source": "PioSOLVER 3", "board": "Ks8s4d", "node": "...",
 *   "ranges": [{ "position": "BB", "range": "AA:1,AKs:0.5" } | { "position": "BB", "combos": { "AsKs": 0.5 } }],
 *   "actions": [{ "name": "bet33", "combos": { "AsKs": 0.25 } }]
 * }
 */
export function importSolverJSON(text: string): ImportResult {
  const errors: string[] = [];
  let data: unknown;
  try { data = JSON.parse(text); } catch (e) { return { ok: false, errors: [`Invalid JSON: ${(e as Error).message}`], warnings: [] }; }
  const d = data as Record<string, unknown>;
  if (d.format !== 'rangelab-solver-v1') return { ok: false, errors: ['Missing "format": "rangelab-solver-v1"'], warnings: [] };
  const toW = (spec: unknown, where: string): [number, number][] | null => {
    try {
      if (typeof spec === 'string') return toSparse(parseRange(spec));
      if (spec && typeof spec === 'object') {
        const w = new Float64Array(NUM_COMBOS);
        for (const [k, v] of Object.entries(spec as Record<string, unknown>)) {
          if (typeof v !== 'number' || v < 0 || v > 1) throw new Error(`${k}: value must be 0–1`);
          for (const c of expandHandSpec(k)) w[c] = v;
        }
        return toSparse(w);
      }
      throw new Error('expected a range string or combo map');
    } catch (e) { errors.push(`${where}: ${(e as Error).message}`); return null; }
  };
  const ranges = Array.isArray(d.ranges) ? (d.ranges as Record<string, unknown>[]).map((r, i) => ({ position: String(r.position ?? `P${i + 1}`), weights: toW(r.range ?? r.combos, `ranges[${i}]`) ?? [] })) : [];
  const actions = Array.isArray(d.actions) ? (d.actions as Record<string, unknown>[]).map((a, i) => ({ name: String(a.name ?? `action${i + 1}`), freqs: toW(a.combos ?? a.range, `actions[${i}]`) ?? [] })) : [];
  let board = '';
  try { board = normalizeBoard(String(d.board ?? '')); } catch (e) { errors.push(`board: ${(e as Error).message}`); }
  if (!ranges.length && !actions.length) errors.push('No ranges or actions found');
  if (errors.length) return { ok: false, errors, warnings: [] };
  return {
    ok: true, errors, warnings: [],
    reference: { id: id(), name: String(d.name ?? 'Imported solver data'), source: String(d.source ?? 'JSON import'), board, node: String(d.node ?? ''), ranges, actions, importedAt: Date.now(), warnings: [] },
  };
}

export function referenceWeights(ref: SolverReference, position?: string): Weights {
  const r = position ? ref.ranges.find((x) => x.position === position) ?? ref.ranges[0] : ref.ranges[0];
  const w = new Float64Array(NUM_COMBOS);
  if (r) for (const [i, x] of r.weights) w[i] = x;
  return w;
}
