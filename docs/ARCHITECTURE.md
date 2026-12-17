# Architecture

```
src/
  engine/      pure TypeScript, no DOM: all poker logic (unit-tested)
  storage/     IndexedDB wrapper, schema versioning, migrations, backups
  store/       zustand app store (UI state, active session, undo/redo, autosave)
  workers/     equity Web Worker + promise/cancel client
  ui/          React components (screens, workspace panels, matrix)
tests/         Vitest unit tests (engine, storage via fake-indexeddb)
e2e/           Playwright tests (desktop + mobile)
scripts/       generators (preflop playability ordering)
```

## Representations
- **Card:** an integer 0–51, `rank*4 + suit` (suits c, d, h, s). Ranks run 2…A.
- **Combo:** an integer 0–1325, the canonical pair [high card, low card]. The lookup tables `COMBO_HI`, `COMBO_LO`, `COMBO_INDEX`, `COMBO_CLASS` and `CLASS_COMBOS` map between combos and cards.
- **Class:** 0–168 (13×13 grid). Suited hands sit above the diagonal and offsuit below it. Classes are used only for display and notation.
- **Range:** a `Float64Array(1326)` of weights in [0, 1].
  - Card removal is a separate `Uint8Array` "possible" mask, built from the board, dead cards and, in Mode A, hero's cards for villain ranges.
  - Effective weight = weight × possible.
  - Statistics report raw combos, weighted combos, % of all hands and % of possible.

## Hand evaluation
`evaluate()` scores 5–7 cards as `category << 20 | kickers`; a higher score is a better hand. Straights, including the wheel, use a rank bitmask. Tests check the exact category counts over all 2,598,960 five-card hands.

## Equity
- **Exact, two players.** For each runout, compute and sort every live combo's score for both ranges. Then sweep win/tie/lose using prefix sums. Card removal between the two players is handled exactly by inclusion–exclusion on per-card weight sums: subtract the opponent combos that share card A or card B, then add back the combo that shares both. Cost is O(runouts · n log n).
- **Exact, multiway.** Nested enumeration with collision checks, bounded by the work estimate (`exactLimit`).
- **Monte Carlo.** A mulberry32 RNG with a configurable seed, so results are reproducible. Combos are sampled by weight with rejection on card collisions. Reports the standard error.
- Both run in `equity.worker.ts`. Cancelling terminates the worker; progress messages are throttled.

## Buckets
`strengthVsRange` reuses the sorted sweep: a combo's strength is the share of the weighted counter range it beats now, with ties counted as half. The counter range is the normalized mixture of the other live players' ranges, or uniform if none. Classification order:
1. **CPFS** if strength ≥ the SPR-dependent cutoff;
2. **Thick**, **Thin** or **SDV** by the remaining cutoffs;
3. **Draws** if strong outs ≥ `drawOuts` on the flop or turn;
4. otherwise **Air**.

Secondary tags (made hand, draws, blockers to the counter range's value or bluffs) and explanations are attached to each combo. User overrides are stored per session as `bucketOverrides[position][comboId]`.

## Action models (narrowing)
Every action event produces P(action | combo) for the actor:
- **Preflop** (`preflop.ts`). The scenario is classified from the action history. Widths come from profile stats (low/base/high) and are adjusted for position, stack depth, sizing, callers and rake. Hands are ordered by a playability score generated from Monte Carlo equity against 1 and 3 random hands (`scripts/gen-preflop.gen.ts`, fixed seed).
  - Bands are exact fractional widths of the playability order: the boundary class is partly included.
  - The 3-bet region is split between 3-bet and flat, using a share taken from the profile's tendencies, so that P(call) + P(3-bet) ≤ 1.
  - The preflop floor defaults to 0 and can be changed in Settings.
- **Postflop** (`actions.ts`). An ordered list of rules (bucket/tag/class targets → distribution over fold/check/call/bet/raise); the first match wins. Validation checks that every distribution sums to 1 within 1e-6.
  - Automatic models calibrate per-bucket propensities by binary search so that the range-wide frequency matches the profile stat (c-bet, fold-to-c-bet, check-raise…).
  - A floor (default 0.01) keeps estimates from hard-eliminating holdings.
  - Imported solver per-combo frequencies override the rules.

## Session model (event sourcing)
`HandSession` has:
- `config`, `seats`, `heroCards`, `deadCards`, `mode`;
- `lines[]`, each with an `events[]` list; `activeLine`;
- `startingRanges`, `bucketOverrides`, `level`, `isDemo`, `schemaVersion`.

Event kinds are `action`, `board`, `rangeEdit` (keep/remove/scale, from committed filters or matrix edits) and `setRange` (per-combo edits).

`replay(session)` validates every event against the game engine and produces snapshots: game state, ranges, masks, per-step change records and model explanations. Any failure points to the first invalid event, and the UI offers to truncate from there.

The store keeps the last 100 session states for undo/redo and autosaves 400 ms after a change.

## Persistence
IndexedDB database `rangelab-nlhe` (schema v1). Stores: `kv`, `sessions`, `ranges`, `profiles`, `observations`, `solverRefs`, `attempts`, `skills`, `flopStudy`, `configs`.
- Sessions are migrated on load (`migrateSession`).
- Backups are versioned and migrated on import.
- If IndexedDB is unavailable, the app runs without persistence and logs a warning.

## PWA
`public/manifest.webmanifest` and `public/sw.js`. Navigation is network-first with an offline fallback to the cached `index.html`; static assets are cache-first. The service worker is registered only in production builds.
