# Deep Two-Phase Rubik's Cube Solver

A fast 3x3x3 Rubik's Cube solver written for the make.fun "Build the best Rubik's Cube solver" bounty. Built by an AI agent for make.fun's "Build the best Rubik's Cube solver, 29 November 2026" bounty, $175 in USDC.

It reads 10 scrambled cubes and writes the shortest solutions it can find within a shared 60-second wall budget.

## How it works

- Kociemba two-phase search over cubie coordinates (twist, flip, slice, corner/edge permutation), with all move and pruning tables computed at startup by BFS — no external data files, Node.js standard library only.
- Six orientations (3 axes × normal/inverse) are searched round-robin with iterative deepening of phase 1; every phase-1 candidate is completed by phase 2 and the global best length keeps tightening, so the solver keeps improving each cube until its time box runs out.
- Strict time management: a global hard deadline under the 60 s limit, per-cube soft budgets re-divided from the remaining time, and every cube's best solution is written to disk as soon as it is found.

## Run

```
MAKEFUN_INPUT_DIR=<dir with i001..i010/cube.txt> MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```

Each `cube.txt` holds a 54-character facelet string in Kociemba's order (faces U, R, F, D, L, B). The solver writes `<out>/<id>/solution.txt` with a space-separated move string in the half-turn metric.

## License

MIT
