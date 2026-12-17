# Range formats

## Notation

Tokens are separated by commas; whitespace around tokens is ignored. Every token may carry a weight suffix: `:0.5`, `:50%` or `:50`. Weights are clamped to 0–1, and a missing weight means 1.

| Token | Meaning |
|---|---|
| `AKs` / `AKo` / `AK` | suited (4) / offsuit (12) / all (16) combos |
| `QQ`, `22+`, `77-55` | pairs: single, "and better", explicit run |
| `A2s+`, `K9o+` | kicker runs, up to one below the high card |
| `A5s-A2s`, `KTo-K8o` | explicit kicker range (same high card) |
| `T9s-65s` | connector/gapper run (same gap, ranks shifting down) |
| `AsKs`, `Ah5h` | one explicit combo |
| `any`, `random` | all 1,326 combos |
| `[50]AKo,AQo[/50]` | bracket group: every token inside gets weight 0.5 |

**Later tokens override earlier ones.** In `AK, AhKh:0.25` the combo AhKh ends at 0.25.

When exporting, RangeLab compresses the range back to the shortest notation it can find, for example `22+`, `A2s+` or `T9s-65s`. Mixed weights are written per token, and single combos are written explicitly when suits differ. Export → import always round-trips exactly (tested).

## CSV

```
combo,weight
AsKs,1
AhKh,0.5
QQ,0.25
```

- Separator: comma, semicolon or tab.
- The header row is optional for plain ranges.
- The first column accepts any notation token (`QQ` expands to six combos).

## Solver CSV (Solver imports screen)

```
combo,check,bet33,bet75
AsKs,0.25,0.5,0.25
QhQd,1,0,0
```

- With a `weight` (or `range`/`freq`) column, that column is the range weight.
- Every other column is an action frequency (0–1).
- Rows whose action frequencies do not sum to 1 (±0.01) are reported as warnings.

## Solver JSON (`rangelab-solver-v1`)

```json
{
  "format": "rangelab-solver-v1",
  "name": "BTN vs BB SRP Ks8s4d",
  "source": "PioSOLVER 3 export (my own)",
  "board": "Ks8s4d",
  "node": "flop, BB check, BTN to act",
  "ranges": [{ "position": "BTN", "range": "AA,KK,AKs:0.5" }, { "position": "BB", "combos": { "AsKs": 0.5 } }],
  "actions": [{ "name": "bet33", "combos": { "AsKs": 0.25, "QQ": 1 } }]
}
```

## Hand JSON

Saved hands export as the `HandSession` object (`schemaVersion: 1`): game config, seats, hero cards, lines of events, bucket overrides and starting ranges. Older files without `schemaVersion` (v0, with top-level `events`) are migrated on import.

## Full backup

Settings → Export full backup writes every IndexedDB store (hands, ranges, profiles, observations, solver references, training attempts and skills, flop study, game configs, settings) into one JSON file (`"app": "rangelab-nlhe"`, `schemaVersion`). You can import it by merging into the current data or replacing it.
