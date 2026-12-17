# RangeLab NLHE: features and status

Status as of version 0.1.0. "Verified" means the feature has a unit test, an end-to-end test, or both (see README → Tests). Features marked *manual* were checked by hand in the running app, without an automated test.

## Implemented

### Core engine (verified by unit tests)
- **1,326-combo engine.** Each range is a `Float64Array(1326)` of per-combo weights in [0, 1]. The 169 hand classes exist only as a display grouping.
- **Exact card removal.** Board, hero and dead cards produce a "possible" mask. Effective weight = stored weight × possible, so removal never overwrites what you stored.
- **Probabilistic narrowing.** Each action multiplies weights by P(action | combo) (new = previous × factor). Weights are chained, never reset.
- **Hand evaluator.** 5/6/7-card evaluator, validated against the exhaustive 5-card category counts.
- **Made-hand and draw detection.** Covers top pair, overpair, sets, two pair, and so on, plus flush draws, nut flush draws, OESD, gutshots, double gutshots, combo draws, backdoors, and exact strong-out counts.
- **Board texture and runout classification.** Covers high card, paired, suit pattern, connectedness, dynamics, straight holdings and shift risk. Turn and river cards are labelled blank, overcard, board-pairing, straight-completing, flush-completing, four-flush, and so on.
- **Six-bucket framework.** Buckets: CPFS (can play for stacks), Thick value, Thin value, Showdown value, Draws, Air. Each combo is classified by its strength against the opposing range, with SPR-dependent CPFS cutoffs. Each combo also gets secondary tags (made hand, draw, blocker tags) and a plain-language explanation. Thresholds are editable in Settings, and you can override the bucket of any single combo.
- **Equity.** Exact enumeration with inclusion–exclusion card removal between ranges (hand vs range, range vs range, multiway) and seeded Monte Carlo with a standard error. Both run in a Web Worker with progress and cancel.
- **Pot odds and EV helpers.** Required equity, call EV, bluff break-even fold equity.
- **River analysis.** Value, bluff and tie combos versus hero; blocked value and blocked bluffs; EV of fold, call, raise and all-in. Every EV states its assumptions: fold frequency, and that the calling range is the strongest part of the range.
- **Blocker analyzer.** Counts per made-hand category (two-card flushes, flushes, straights, sets, two pair, full houses and better, nuts), with and without hero's cards. Shows counterfactuals ("if you held X instead") and lists the blocked combos.
- **Game engine.** 2/6/8/9/10-handed; blinds, antes (none, per-player, BB ante), straddle; legal-action validation with minimum-raise rules; pot, effective stack, SPR, side pots; rake/drop calculator (only once you enter the structure).
- **Event-sourced hand timeline.** Every action, board card and range edit is an event. Ranges are always recomputed by replaying events. You can step through, insert, edit and remove events, branch into alternative lines, and compare lines. Undo/redo is supported.
- **Mode A / Mode B.** Mode A (actual hand) removes hero's cards from opponent ranges. Mode B (range vs range) does not; the Blockers tab shows what hero's cards *would* block.
- **Action models.**
  - Preflop: scenario detection (RFI, limp, iso, cold call, blind defense, 3/4/5-bet, squeeze, limp-reraise, calls vs re-raises) with profile, stack, size, caller and rake adjustments, and a written assumptions list. Strong hands in the 3-bet region are split between 3-bet and flat rather than removed.
  - Postflop: automatic models calibrated per bucket to profile stats, with a configurable floor (default 1%) so no holding is hard-eliminated by an estimate. Or user rule tables (first match wins), where every rule's distribution must sum to 100%.
- **Advanced filters.** AND/OR/NOT trees over buckets, made hands, draws, tags, classes, weights and blockers. A filter is a *view* until you explicitly commit it as keep/remove/scale. Commits are recorded as events and can be undone.
- **Predictive comparison.** Compares the predicted range against a reference (a solver import or your own range) and the estimated range. Reports weighted overlap, eliminated, over- and under-estimated combos, class and bucket differences, and overlooked bluffs or value. Includes what-if scenarios (opponent underbluffs, overbluffs, overcalls, slow-plays; draws played aggressively or passively).
- **Flop database.** All 22,100 flops → 1,755 suit-isomorphic classes (with weights) → 455 rank structures, verified in tests.
- **Random flop, turn and river** (verified by unit and e2e tests). A random draw never uses a known card (board, hero's hole cards, dead cards, or players' exact hands in the equity calculator). Flops come in two modes, chosen in Settings, the same as in the Flop Bucket Drill:
  - **Real deal odds** (default): every one of the 22,100 flops is equally likely, so each class comes up in proportion to its weight.
  - **Each class equally**: each of the 1,755 classes is equally likely; this over-samples monotone, paired and trips boards for study.

  Turns and rivers are uniform over the cards left in the deck.
- **Training engine.** Eight exercise types: combo counting, blocker counting, bucket classification, hand/draw identification, range painting, equity estimation, river value/bluff counting, and runout classification. Five difficulties (Beginner → God Mode). Reference answers are computed by the engine. Range-painting references name their source (illustrative preset, your preset, or a solver import). Spaced repetition uses Leitner boxes per skill.
- **Persistence.** IndexedDB with a versioned schema, session migration (v0 → v1), and full backup export/import (merge or replace). Covered by tests with fake-indexeddb.

### User interface (verified by Playwright on desktop and mobile)
- **Dashboard.** Saved hands (open, duplicate, export, delete), hand JSON import, new-hand wizard, demo hand.
- **Hand workspace.**
  - Setup panel: game preset, blinds/ante/straddle, rake fields with a verification checkbox, seats, profiles, Mode A/B, starting-range overrides.
  - Board and actions: legal actions only, bet-size buttons from 10% to 300% pot and 2–5× opens, custom amounts, deal-street picker that prevents duplicate cards, three **dice** (random flop / turn / river), contributions and side pots. Clicking any empty board slot (“+”) or a die while betting is still open asks to check the street down (calling an open bet) and records those actions before dealing (verified by e2e test). After stepping back in the timeline to before a street that is already dealt, a die, “+” or “Deal random …” asks to **replace** that street's cards instead of adding a second board (which used to cause “Duplicate card” errors); the actions after it are kept (verified by e2e test).
  - **Follow action** (verified by e2e test): after every action — and when stepping through the timeline — the matrix switches to the player who is next to act; that seat's tab is marked ▶. A checkbox above the matrix (or Settings) turns it off.
  - **Bucket colours** (styles.css `--b-*`, `--h-*`): every engine bucket, drill bucket and drill sub-bucket has its own colour, separately tuned for dark and light themes. They were picked in OKLCH so that any two of the 30 colours, and the empty-cell background, stay clearly apart (minimum OKLab distance 0.087 dark / 0.088 light; before, sub-buckets were tints of their parent and the first one was identical to it). Highlighted cells put a small backing behind the hand name and count so the text stays readable on any colour. *Manual:* checked by screenshot in both themes.
  - **Cell combo counts** (verified by e2e test): each cell shows *available/total* combos — combos still in the range and not blocked by the board, dead or hero cards, out of 6/4/12 — recomputed at every step. The Cells menu (or Settings) switches to average weight % or both.
  - **Colour modes**: Equity computes by itself for the seat being viewed (vs the hero's hand when known, otherwise vs the other live ranges; exact when cheap, else Monte Carlo in the worker) and shows each cell's average equity; Blockers hatches board/dead-blocked combos in grey and hero-blocked combos in red, with an explanation; Action freq says when the seat hasn't acted yet. Changing mode clears a bucket highlight. The Blockers tab can analyse any two picked cards against any live range, no hero cards needed (verified by e2e test).
  - **Seat range editor** (verified by e2e test). Each in-hand seat has a tab above the matrix; **Edit <seat> range** paints/erases cells at a brush weight (clicking a cell already at the brush weight erases it), takes range notation or a library preset, and saves either as the seat's starting range or as a range-set event at the current step of the hand. Works for the hero's perceived range too.
  - **Bucket / sub-bucket highlight** (verified by e2e test). The Buckets tab lists, per seat, RangeLab's engine buckets and the Flop Drill buckets with their sub-buckets (CPFS tiers, Thick types, the other 18-sub-bucket leaves), weighted/raw/share. Clicking a row colours exactly those combos in the matrix in the row's legend colour and dims the rest. Checkboxes, Shift/Ctrl-click, "Select all buckets / sub-buckets", "all subs" per bucket and "Deselect all" select several at once. Each table has a subtotal after every bucket's sub-buckets and a total row; a "Selected" line and the matrix chips give the weighted and raw combos highlighted (each combo counted once, under the most specific selected row).
  - **Combo pop-up**: clicking a matrix cell opens a pop-up with every suit combo of that cell — cards, weight, blocked/possible (board/dead vs hero), bucket and made hand on a board, equity and P(last action) when available — with ←/→ to the previous/next cell (↑/↓ a row) and Esc to close. In the workspace it also shows the board next to the cell name, each combo's **Flop Drill bucket and sub-bucket** (the drill's rules ported to `src/engine/drillBuckets.ts`: 6 buckets, 18 sub-buckets, CPFS tiers Nut/Strong/Vulnerable and Thick types; unit-tested against the drill guide's examples), a sub-bucket breakdown for the cell, each combo's weight at the end of preflop, and the cell's **range history** (start, every action that changed this range, the current step) — clicking a row moves the hand to that step, so the preflop ranges can be checked action by action. It can be switched off in the matrix panel or Settings; it does not open while painting (verified by e2e test).
  - 13×13 matrix: weight, bucket, action-likelihood, equity and blocker colour modes; drag and multi-select (touch toggle); filter dimming or hiding.
  - Inspector: per-combo weights (editable), bucket override, explanations.
  - Timeline: lines and branches, event editing. **↺ Reset hand** clears every action and board card of the current line and goes back to the start (blinds posted); seats, stacks, profiles, hero and dead cards stay, and if starting ranges are set it asks whether to reset those too. One Ctrl+Z undoes it (verified by e2e test).
  - Range evolution table per step.
  - Tools: Filters, Buckets, Blockers, Equity, River, Action model, Compare.
  - Keyboard shortcuts: ←/→, Home/End, Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y, 1–5, Esc.
- **Range library.** Illustrative presets and your own ranges. Paint brush with adjustable weight; suit-level editor; notation editor with live validation; import and export as notation, CSV or JSON.
- **Equity calculator.** 2–6 players, each a hand or a range; board and dead cards; random flop / turn / river dice; auto, exact or Monte Carlo; pot-odds and bluff break-even calculators.
- **Opponent profiles.** Twelve templates plus custom profiles. Each stat has low/base/high values, tendency sliders, and a sample-size confidence indicator. Observations are stored against private nicknames.
- **Flop study.** Filter by high card, pairing, suits, connectedness and status; pagination; a random flop drawn from the flops that match the filters, with random turn and river cards labelled by runout type; status, notes and solver-file reference per flop; CSV import/export; open any flop as a BTN vs BB hand.
- **Solver imports.** Pio-style range strings, CSV (weights or per-action frequencies) and RangeLab JSON. Imports are validated with error and warning lists and can be viewed in a matrix. Per-action frequencies can drive the postflop model.
- **Training.** Exercise UI with grading and feedback; adaptive selection (overdue and weak skills first); progress view by type and by skill box.
- **Settings.** Dark/light theme; colour-blind palette (Okabe–Ito); bucket thresholds; floors; Monte Carlo samples; seed; exact-enumeration limit; backup export/import; remove demo data; delete all data (with confirmation); shortcut list.
- **Responsive layout.** Three-column workspace on desktop, two columns at ≤1280px, tabbed single column at ≤860px.
- **PWA.** Web manifest and a service worker (offline after the first load of the production build). *Manual:* installability was not tested on a real device.

## Not implemented / known limitations

- **No direct PioSOLVER control (UPI).** A browser cannot launch or talk to a local solver process. Only file and clipboard import is implemented. The desktop bridge design is in SOLVER_INTEGRATION.md.
- **No poker-site hand-history import** (PokerStars/GG text formats). Hands are entered manually or imported as RangeLab JSON.
- **No real GTO preflop charts.** All presets are illustrative. Import your own solver ranges or save your own presets to replace them.
- **No population database.** Profile statistics are templates until you enter your own numbers or observations. Observations do not yet update profile stats automatically; you adjust the low/base/high values yourself.
- **Bucket classification approximates.** It uses current-board strength against the opposing range plus draw outs. It is not a solver EV calculation, and thresholds and blocker tags are heuristics, explained in the UI.
- **Automatic postflop models are heuristic.** They calibrate per bucket to profile stats such as c-bet and fold-to-c-bet. They are assumptions; use the rule editor or solver frequencies for more control.
- **Exact multiway equity has a work limit.** Enumeration is capped (Settings → exact limit). Larger problems fall back to Monte Carlo, and the method used is always shown.
- **The PWA icon is SVG only.** Some platforms want PNG icons to offer installation.
- **The UI has had limited accessibility testing.** Keyboard navigation covers the main controls, but there has been no full screen-reader audit.
- **No cloud sync or multi-device storage.** Use backup export/import.
