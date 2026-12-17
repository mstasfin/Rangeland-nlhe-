# Solver integration

## What exists today: import adapters

RangeLab bundles **no solver**. It does not contact, emulate or pretend to run one. All solver data comes from files you export yourself from your own licensed software:

| Format | Use |
|---|---|
| Pio-style range string `AA:1,AKs:0.5,AhKh:0.25` | one player's range at a node |
| CSV `combo,weight` or `combo,action1,action2…` | ranges or per-action frequencies |
| JSON `rangelab-solver-v1` | several ranges and actions with board and node metadata |

Every import is validated before it is stored:
- invalid combos, out-of-range values, and duplicate or invalid board cards are reported as errors;
- action rows that do not sum to 100% are reported as warnings.

Imported references are labelled "Solver import" wherever they appear. You can use them in two places:
1. **Compare → Predicted vs reference.** Scores your predicted range against the solver range.
2. **Action model → Solver frequencies.** Per-combo action frequencies replace the heuristic model for that action; these are marked as rule `-2` in the explanation.

**Save to range library** stores a solver range as a library preset with source *Solver import*. From there you can use it as a starting range or in comparisons.

## What does not exist: direct PioSOLVER control (UPI)

PioSOLVER exposes the Universal Poker Interface (UPI), a text protocol over the stdin/stdout of a local process. A web page cannot start local processes or open arbitrary sockets, so **RangeLab cannot drive PioSOLVER directly**. Nothing in the app claims otherwise.

### Planned bridge (design only, not implemented)

```
RangeLab (browser)  ⇄  WebSocket ws://127.0.0.1:<port>  ⇄  rangelab-bridge (local Node/Python)  ⇄  PioSOLVER UPI (stdin/stdout)
```

- **The bridge** is a small local program the user runs. It binds to localhost only, requires a per-session token shown to the user, and accepts a whitelist of read-mostly UPI commands: `load_tree`, `show_range`, `show_strategy`, `show_node`, `calc_results`.
- **Requests from RangeLab** carry a tree file path and a node line. Responses are converted to the `rangelab-solver-v1` structure and go through the same validator as file imports.
- **The UI would show the connection state honestly:** disconnected, connected, or error, with the solver version reported by the bridge. Nothing would be displayed as solver output unless it came from the bridge.
- **The app works fully without the bridge.**

UPI command names and output formats must be checked against your PioSOLVER version's documentation before you build the bridge. This document describes an architecture, not a verified protocol transcript.
