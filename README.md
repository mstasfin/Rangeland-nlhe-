# RangeLab NLHE

A combination-level No-Limit Hold'em range study application for **off-table study and post-session review**.
It runs entirely in the browser (React + TypeScript + Vite). Data stays in IndexedDB on your device, and it installs as a PWA.

> RangeLab is a study tool. It does not connect to poker clients, read tables, or give real-time advice. Do not use it during play.

## Quick start

Requirements: Node.js 20+ and npm.

```bash
npm install
npm run dev          # development server, http://localhost:5173
npm run build        # typecheck + production build into dist/
npm run preview      # serve the production build, http://localhost:4173
```

The production build is a static site (`dist/`) and can be hosted anywhere. It uses relative paths, so a sub-folder works too.

## Claude artifact version

The same production build runs as a private Claude artifact. Inside that sandboxed frame, native `confirm`/`prompt`/`alert` dialogs, file downloads and service workers are blocked, so:
- confirmations and prompts use in-page dialogs;
- every export opens a dialog with **Copy** and a **Download file** attempt;
- the service worker registers only when the app runs top-level, not in a frame.

IndexedDB storage stays in the viewer's own browser; if it is unavailable, a red banner says so.

To update the artifact: run `npm run build`, then republish the files in `dist/` (except `sw.js`).

## Tests

```bash
npm test             # Vitest: engine + storage unit tests (46 tests)
npm run typecheck    # TypeScript strict mode
npm run e2e          # Playwright: desktop (1440×900) and mobile (Pixel 7) flows (builds first)
```

The unit tests include every required check from the specification. Some examples:
- 1,326 combos; card removal; per-combo weights 0–1; weight chaining (0.8×0.5×0.4×0.25 = 0.04)
- A♠ blocks 9 of the 45 two-spade flush combos on K♠8♠4♦2♥Q♠, leaving 36
- the evaluator's 5-card category counts over all 2,598,960 hands
- exact equity cross-checked by brute force; seeded Monte Carlo reproducibility
- 22,100 flops → 1,755 isomorphism classes → 455 rank structures
- side pots, min-raise validation, event replay, undo, branch, backup/restore, schema migration

The e2e suite opens every screen and checks for zero console or runtime errors. It also builds a hand (open, call, flop, check, bet, call), checks undo/redo, reloads to confirm persistence, runs equity in the worker, and answers 12 training exercises. All of this runs on both desktop and mobile layouts.

## Documentation

- [docs/FEATURES.md](docs/FEATURES.md): what is implemented, how to use it, and **what is not implemented**
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): engine design, data model, algorithms, persistence
- [docs/RANGE_FORMAT.md](docs/RANGE_FORMAT.md): range notation, CSV, and JSON formats
- [docs/SOLVER_INTEGRATION.md](docs/SOLVER_INTEGRATION.md): solver import adapters and the planned PioSOLVER/UPI bridge

## Honesty rules built into the app

- Preflop ranges are **illustrative baselines**, generated from a playability ordering. They are never labelled GTO.
- Profile templates (Nit, TAG, LAG, Station…) are **assumptions** with low/base/high estimates, not measured population data.
- Casino presets ship with **rake unset** and are marked unverified. You enter and verify the rake/drop structure yourself.
- No solver is bundled or contacted. Solver data appears only when you import your own exports, and it is labelled as a solver import.
- The demo hand is marked **DEMO**. You can remove it (Settings → Remove demo data).
