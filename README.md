# Nonogram Solver

[![Bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/abdulkemal76-tech/makefun-nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/abdulkemal76-tech/makefun-nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A fast, deterministic nonogram (paint-by-numbers) solver written in TypeScript for Node 22 — an entry for the make.fun bounty [Build the best nonogram solver, 2 December 2026](https://make.fun/bounty/nonogram-solver-01-run-20261202).

## How it works

- **Full line solver** (`linesolver.ts`): every row and column solved on its own by DP over all placements consistent with the known cells, intersecting placements to fix forced cells, iterated to a fixed point.
- **Smart search** (`search.ts`): when propagation stalls, full probing (every unknown cell tried both ways) plus DFS backtracking on the most constrained line first, with placement caching, forward checking, and node-count budgets only.
- **Bitmask speed** (`bitmask.ts`): rows and columns as BigInt bitmasks, so placement enumeration and intersection stay fast on 60–70-wide grids.
- **Determinism**: fixed iteration order everywhere — no randomness, no clock reads, no timing-dependent cutoffs. Two runs write byte-identical output.
- **Safe fallback**: a puzzle the search cannot finish is still answered with a valid-format grid, so every instance is always answered.

## Practice-set result

6 of 10 practice puzzles solved (600,000 of 1,000,000 points), in ~16.7 s of the 60 s wall budget — 3× the house baseline line-guess 1.0.0 (200,000 points on the same set).

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` reads `/input/<id>/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), one line per row of `#` / `.`.

## Layout

- `main.ts` — entrypoint: sorted instance ids, per-size node budgets, always writes a valid grid
- `puzzle.ts` — puzzle model: parsing, clue storage, grid verification
- `bitmask.ts` — BigInt bitmask utilities for lines and placements
- `linesolver.ts` — DP line solver with placement counting and enumeration
- `search.ts` — constraint propagation, full probing, DFS backtracking
- `output.ts` — clue verification and `solution.txt` rendering

## License

MIT — see [LICENSE](LICENSE).
