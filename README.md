# Rubik's Cube Solver v2 — Kociemba Two-Phase, Three Axes

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/diboyy/rubiks-cube-solver-01-run-20261206-entry-v2/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/diboyy/rubiks-cube-solver-01-run-20261206-entry-v2/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

Entry for [rubiks-cube-solver-01-run-20261206](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206): one program answers 10 scrambled 3×3×3 cubes in a single run.

## How it works

`main.ts` (Node 22, erasable TypeScript) implements Kociemba's two-phase
algorithm from scratch, run on **three axes** (UD, RL, FB) with the shortest
solution kept:

- Cubie model (`cp`/`co`/`ep`/`eo`) with all 18 moves derived from the six
  basic face turns.
- Phase 1 (IDA\* into the G1 subgroup): twist (2187), flip (2048) and slice
  (495) coordinates, plus combined flip×slice and twist×slice pruning
  tables.
- Phase 2 (10 moves: U/D any power, R/L/F/B half only): corner-perm (40320),
  UD-edge-perm (40320) and slice-perm (24) coordinates, plus combined
  corner×slice and edge×slice pruning tables.
- One-direction axis pruning (U-then-D allowed, D-then-U not — the moves
  commute), heuristic-ordered phase-2 search, and best-of-many phase-1
  enumeration: many phase-1 prefixes are tried and the shortest total
  solution is kept, instead of stopping at the first one.
- Three axes: the cube is re-expressed (whole-cube rotation + colour
  relabel) so each of the UD, RL and FB axis pairs becomes the two-phase
  U/D axis; the solver runs on all three and the shortest solution wins.
  A different G1 subgroup fits each scramble differently, so the minimum
  over axes is consistently shorter than any single axis.
- Deterministic by construction: fixed node budgets per cube, never the
  wall clock, `Date`, environment variation or randomness — two executions
  write identical bytes.

## Run

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `<input>/<id>/cube.txt` (54-letter Kociemba facelets) and writes
`<output>/<id>/solution.txt` (space-separated moves) for `i001`–`i010`.
