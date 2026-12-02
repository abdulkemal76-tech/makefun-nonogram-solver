// main.ts — entrypoint: solve every instance of a set in one run.
//
// Reads /input/<id>/puzzle.txt for each instance id (sorted), solves it with
// a size-based node budget, and writes /output/<id>/solution.txt, creating
// the output directory itself. MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override the paths for local runs.
//
// Determinism is by construction: fixed iteration order everywhere, no
// randomness, no clock reads, and every cutoff is a node count, so two
// executions write byte-identical output.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePuzzle, type Puzzle } from './puzzle.ts';
import { solvePuzzle } from './search.ts';
import { solutionText, verifyGrid } from './output.ts';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/**
 * Node budget for one puzzle, by its larger side. Small puzzles solve in a
 * handful of nodes; the mid-size ones get enough to finish; the big 60-70
 * ones get a bounded share each. Budgets are node counts, not seconds, so
 * the run is deterministic — but they are sized from measured speed so the
 * whole set stays well inside the 60-second wall even on a slower grader:
 * the big puzzles are the long pole, and a puzzle that does not solve in
 * its share is answered by the fallback instead of eating the wall.
 */
function nodeBudgetFor(p: Puzzle): number {
  const m = Math.max(p.width, p.height);
  if (m <= 30) return 100000;
  if (m <= 50) return 200000;
  return 50000;
}

/**
 * A global node budget for the whole set, shared across the ten puzzles
 * in id order. Solved puzzles spend almost nothing, so the remainder flows
 * to the hard ones — but the total can never exceed the cap, which is what
 * keeps the run inside the wall.
 */
const GLOBAL_NODE_BUDGET = 210000;
let nodesRemaining = GLOBAL_NODE_BUDGET;

function solveInstance(id: string): void {
  const puzzle = parsePuzzle(
    readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'),
  );
  const budget = Math.min(nodeBudgetFor(puzzle), nodesRemaining);
  const result = solvePuzzle(puzzle, budget);
  nodesRemaining = Math.max(0, nodesRemaining - result.nodes);
  const check = verifyGrid(puzzle, result.grid);
  const text = solutionText(puzzle, result.grid);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), text);
  // One terse progress line per instance on stderr; never part of the output.
  const status = check.solved ? 'solved' : 'partial';
  const via = result.fallback ? 'fallback' : 'search';
  process.stderr.write(
    `${id}: ${status} ${check.rowsSatisfied + check.colsSatisfied}/${check.totalClues} clues ` +
      `nodes=${result.nodes} via=${via}\n`,
  );
}

for (const id of readdirSync(INPUT_DIR).sort()) {
  solveInstance(id);
}
