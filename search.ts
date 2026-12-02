// search.ts — constraint propagation to a fixed point, full probing, then
// smart search.
//
// Propagation: a work queue of dirty rows and columns. Solving a line that
// changes a cell marks the crossing line dirty, until no line changes any
// more. A line with no feasible placement is a contradiction. Propagation
// is seeded: a child state only re-solves the lines its changed cells
// touch, because its parent was already at a fixed point — this is what
// makes probing affordable.
//
// Full probing: at a stall, every unknown cell is tried both ways with
// propagation. A value that contradicts is ruled out — and the whole
// propagated grid of the surviving value is adopted, since every cell it
// settled is forced. When neither value contradicts, the cells the two
// trial grids agree on are forced, and the grid is propagated again.
// Passes repeat until a full pass moves nothing. Probing is the engine
// that collapses the search tree: a stall node usually fixes many cells
// instead of guessing blindly.
//
// Search: depth-first backtracking on the most constrained line first.
// When that line has few placements the search branches on whole
// placements; otherwise it branches on the single most informative cell
// of the line — the one whose filled fraction across the line's placements
// is closest to a half — trying the majority value first. After every
// assignment the search propagates again (forward checking).
//
// Cutoffs are node counts only, never wall-clock, so two runs produce
// byte-identical output.
//
// Fallback: if the node budget runs out before a solution is found, the
// best partial grid seen (most known cells) is completed greedily —
// row-first and column-first completions are both tried and the one
// satisfying more clues wins — so a puzzle never goes unanswered.

import {
  countSatisfied,
  emptyGrid,
  knownCount,
  type Puzzle,
} from './puzzle.ts';
import {
  countPlacements,
  enumeratePlacements,
  solveLine,
} from './linesolver.ts';
import { applyMaskToLine, fullMask } from './bitmask.ts';

export interface SolveResult {
  grid: Int8Array;
  solved: boolean;
  nodes: number;
  fallback: boolean;
  /** True when the node budget ran out before the search finished. */
  exhausted: boolean;
}

type PropStatus = 'solved' | 'stalled' | 'contradiction';

/** Which lines start dirty. null means every line (a fresh grid). */
interface Seed {
  rows: number[];
  cols: number[];
}

/**
 * Propagate a grid to a fixed point. `line` is a reusable scratch array
 * sized to the longest line of the puzzle. With a seed, only the seeded
 * lines and whatever they cascade into are re-solved.
 */
function propagate(
  p: Puzzle,
  grid: Int8Array,
  line: Int8Array,
  seed: Seed | null,
): PropStatus {
  const dirtyR = new Uint8Array(p.height);
  const dirtyC = new Uint8Array(p.width);
  const stackR: number[] = [];
  const stackC: number[] = [];
  if (seed === null) {
    for (let r = p.height - 1; r >= 0; r--) {
      dirtyR[r] = 1;
      stackR.push(r);
    }
    for (let c = p.width - 1; c >= 0; c--) {
      dirtyC[c] = 1;
      stackC.push(c);
    }
  } else {
    for (const r of seed.rows) {
      if (!dirtyR[r]) {
        dirtyR[r] = 1;
        stackR.push(r);
      }
    }
    for (const c of seed.cols) {
      if (!dirtyC[c]) {
        dirtyC[c] = 1;
        stackC.push(c);
      }
    }
  }

  while (stackR.length > 0 || stackC.length > 0) {
    while (stackR.length > 0) {
      const r = stackR.pop()!;
      dirtyR[r] = 0;
      const base = r * p.width;
      for (let c = 0; c < p.width; c++) line[c] = grid[base + c]!;
      const st = solveLine(line.subarray(0, p.width), p.rows[r]!);
      if (st === 'contradiction') return 'contradiction';
      if (st === 'changed') {
        for (let c = 0; c < p.width; c++) {
          if (grid[base + c] !== line[c]) {
            grid[base + c] = line[c]!;
            if (!dirtyC[c]) {
              dirtyC[c] = 1;
              stackC.push(c);
            }
          }
        }
      }
    }
    while (stackC.length > 0) {
      const c = stackC.pop()!;
      dirtyC[c] = 0;
      for (let r = 0; r < p.height; r++) line[r] = grid[r * p.width + c]!;
      const st = solveLine(line.subarray(0, p.height), p.cols[c]!);
      if (st === 'contradiction') return 'contradiction';
      if (st === 'changed') {
        for (let r = 0; r < p.height; r++) {
          if (grid[r * p.width + c] !== line[r]) {
            grid[r * p.width + c] = line[r]!;
            if (!dirtyR[r]) {
              dirtyR[r] = 1;
              stackR.push(r);
            }
          }
        }
      }
    }
  }

  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === -1) return 'stalled';
  }
  return 'solved';
}

interface SearchState {
  p: Puzzle;
  line: Int8Array;
  nodes: number;
  budget: number;
  bestKnown: number;
  bestGrid: Int8Array;
  exhausted: boolean;
}

/** Remember the most-determined partial grid seen so far. */
function noteBest(s: SearchState, grid: Int8Array): void {
  const kc = knownCount(grid);
  if (kc > s.bestKnown) {
    s.bestKnown = kc;
    s.bestGrid = grid.slice();
  }
}

/**
 * Pick the branching line: the row or column with the fewest consistent
 * placements (more than one). Returns null when every line is determined.
 *
 * Counting placements for every line at every node is the hot path, so the
 * candidates are shortlisted first by unknown-cell count — one cheap pass
 * over the grid — and only the few most-constrained lines get their
 * placements counted. Lines with few unknowns almost always have the
 * fewest placements, so the shortlist keeps the same branching quality
 * at a fraction of the cost.
 */
function pickBranchLine(
  s: SearchState,
  grid: Int8Array,
): { isRow: boolean; index: number; count: number } | null {
  const { p, line } = s;
  const unkR = new Int32Array(p.height);
  const unkC = new Int32Array(p.width);
  for (let r = 0; r < p.height; r++) {
    for (let c = 0; c < p.width; c++) {
      if (grid[r * p.width + c] === -1) {
        unkR[r]!++;
        unkC[c]!++;
      }
    }
  }
  // Shortlist: the 6 lines with the fewest unknown cells (deterministic
  // tie-break: rows before columns, lower index first).
  interface Cand {
    isRow: boolean;
    index: number;
    unknown: number;
  }
  const cands: Cand[] = [];
  const consider = (cand: Cand): void => {
    if (cand.unknown === 0) return;
    let at = cands.length;
    for (let i = 0; i < cands.length; i++) {
      const cur = cands[i]!;
      if (
        cand.unknown < cur.unknown ||
        (cand.unknown === cur.unknown &&
          (cand.isRow === cur.isRow
            ? cand.index < cur.index
            : cand.isRow && !cur.isRow))
      ) {
        at = i;
        break;
      }
    }
    cands.splice(at, 0, cand);
    if (cands.length > 6) cands.pop();
  };
  for (let r = 0; r < p.height; r++) {
    consider({ isRow: true, index: r, unknown: unkR[r]! });
  }
  for (let c = 0; c < p.width; c++) {
    consider({ isRow: false, index: c, unknown: unkC[c]! });
  }

  let best: { isRow: boolean; index: number; count: number } | null = null;
  for (const cand of cands) {
    let count: number;
    if (cand.isRow) {
      const base = cand.index * p.width;
      for (let c = 0; c < p.width; c++) line[c] = grid[base + c]!;
      count = countPlacements(
        line.subarray(0, p.width),
        p.rows[cand.index]!,
        100000,
      );
    } else {
      for (let r = 0; r < p.height; r++) {
        line[r] = grid[r * p.width + cand.index]!;
      }
      count = countPlacements(
        line.subarray(0, p.height),
        p.cols[cand.index]!,
        100000,
      );
    }
    if (count <= 1) continue;
    if (best === null || count < best.count) {
      best = { isRow: cand.isRow, index: cand.index, count };
      if (count === 2) return best;
    }
  }
  return best;
}

const MAX_LINE_BRANCH = 64;
const MAX_CELL_STATS = 5000;

interface ProbeOutcome {
  result: 'solved' | 'progress' | 'none' | 'contradiction' | 'exhausted';
  seed: Seed | null;
}

/**
 * Full probing: every unknown cell is tried filled and empty, each trial
 * propagated from a seed of just that cell's row and column. A value that
 * contradicts is ruled out and the surviving trial's whole propagated
 * grid is adopted, since every cell it settled is forced. When neither
 * value contradicts, the cells the two trial grids agree on are forced
 * and the grid is propagated again. Passes repeat until a full pass
 * moves nothing.
 */
function fullProbe(s: SearchState, grid: Int8Array): ProbeOutcome {
  const { p } = s;
  let movedAny = false;
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== -1) continue;
      const r = Math.floor(cell / p.width);
      const c = cell % p.width;
      const seed: Seed = { rows: [r], cols: [c] };

      if (s.nodes >= s.budget) {
        s.exhausted = true;
        return { result: 'exhausted', seed: null };
      }
      s.nodes++;
      const a = grid.slice();
      a[cell] = 1;
      const sa = propagate(p, a, s.line, seed);
      if (sa === 'solved') {
        grid.set(a);
        return { result: 'solved', seed: null };
      }

      if (s.nodes >= s.budget) {
        s.exhausted = true;
        return { result: 'exhausted', seed: null };
      }
      s.nodes++;
      const b = grid.slice();
      b[cell] = 0;
      const sb = propagate(p, b, s.line, seed);
      if (sb === 'solved') {
        grid.set(b);
        return { result: 'solved', seed: null };
      }

      if (sa === 'contradiction' && sb === 'contradiction') {
        return { result: 'contradiction', seed: null };
      }
      if (sa === 'contradiction') {
        grid.set(b);
        moved = true;
        movedAny = true;
      } else if (sb === 'contradiction') {
        grid.set(a);
        moved = true;
        movedAny = true;
      } else {
        const fixSeed: Seed = { rows: [], cols: [] };
        const seenR = new Uint8Array(p.height);
        const seenC = new Uint8Array(p.width);
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === -1 && a[i] !== -1 && a[i] === b[i]) {
            grid[i] = a[i]!;
            changed = true;
            const rr = Math.floor(i / p.width);
            const cc = i % p.width;
            if (!seenR[rr]) {
              seenR[rr] = 1;
              fixSeed.rows.push(rr);
            }
            if (!seenC[cc]) {
              seenC[cc] = 1;
              fixSeed.cols.push(cc);
            }
          }
        }
        if (changed) {
          if (s.nodes >= s.budget) {
            s.exhausted = true;
            return { result: 'exhausted', seed: null };
          }
          s.nodes++;
          const st = propagate(p, grid, s.line, fixSeed);
          if (st === 'contradiction') return { result: 'contradiction', seed: null };
          if (st === 'solved') return { result: 'solved', seed: null };
          moved = true;
          movedAny = true;
        }
      }
    }
  }
  return movedAny
    ? { result: 'progress', seed: { rows: [], cols: [] } }
    : { result: 'none', seed: null };
}

/**
 * The most informative unknown cell of a line: across the line's
 * placements, the cell whose filled fraction is closest to a half splits
 * the remaining placements most evenly. Returns the cell position in the
 * line and the value to try first (the majority value).
 */
function pickBranchCell(
  line: Int8Array,
  clue: number[],
): { cell: number; firstValue: number } | null {
  const placements = enumeratePlacements(line, clue, MAX_CELL_STATS);
  let firstUnknown = -1;
  for (let t = 0; t < line.length; t++) {
    if (line[t] === -1) {
      firstUnknown = t;
      break;
    }
  }
  if (firstUnknown < 0) return null;
  if (placements === null || placements.length === 0) {
    return { cell: firstUnknown, firstValue: 1 };
  }
  const n = line.length;
  const fillCount = new Int32Array(n);
  for (const pl of placements) {
    for (let t = 0; t < n; t++) {
      if (line[t] === -1 && ((pl.filled >> BigInt(t)) & 1n) === 1n) {
        fillCount[t]!++;
      }
    }
  }
  const total = placements.length;
  let bestCell = firstUnknown;
  let bestScore = 2; // |fraction - 1/2| * 2, lower is more even
  let bestFirst = 1;
  for (let t = 0; t < n; t++) {
    if (line[t] !== -1) continue;
    const frac = fillCount[t]! / total;
    const score = Math.abs(frac - 0.5) * 2;
    if (score < bestScore) {
      bestScore = score;
      bestCell = t;
      bestFirst = frac >= 0.5 ? 1 : 0;
    }
  }
  return { cell: bestCell, firstValue: bestFirst };
}

/** Branch on the most constrained line (whole placements, else one cell). */
function branch(s: SearchState, grid: Int8Array): boolean {
  const branchLine = pickBranchLine(s, grid);
  if (branchLine === null) return false; // stalled but no line to branch on
  const branch = branchLine;
  const { p } = s;

  if (branch.isRow) {
    const r = branch.index;
    const base = r * p.width;
    const line = new Int8Array(p.width);
    for (let c = 0; c < p.width; c++) line[c] = grid[base + c]!;
    if (branch.count <= MAX_LINE_BRANCH) {
      const placements = enumeratePlacements(line, p.rows[r]!, MAX_LINE_BRANCH);
      if (placements !== null) {
        for (const pl of placements) {
          const child = grid.slice();
          const childLine = new Int8Array(p.width);
          for (let c = 0; c < p.width; c++) childLine[c] = child[base + c]!;
          applyMaskToLine(childLine, pl.filled);
          const seed: Seed = { rows: [r], cols: [] };
          for (let c = 0; c < p.width; c++) {
            if (child[base + c] !== childLine[c]) {
              child[base + c] = childLine[c]!;
              seed.cols.push(c);
            }
          }
          if (dfs(s, child, seed)) {
            grid.set(child);
            return true;
          }
          if (s.exhausted) return false;
        }
        return false;
      }
    }
    const pick = pickBranchCell(line, p.rows[r]!);
    if (pick === null) return false;
    const order = pick.firstValue === 1 ? [1, 0] : [0, 1];
    for (const value of order) {
      const child = grid.slice();
      child[base + pick.cell] = value;
      if (dfs(s, child, { rows: [r], cols: [pick.cell] })) {
        grid.set(child);
        return true;
      }
      if (s.exhausted) return false;
    }
    return false;
  }

  const c = branch.index;
  const line = new Int8Array(p.height);
  for (let r = 0; r < p.height; r++) line[r] = grid[r * p.width + c]!;
  if (branch.count <= MAX_LINE_BRANCH) {
    const placements = enumeratePlacements(line, p.cols[c]!, MAX_LINE_BRANCH);
    if (placements !== null) {
      for (const pl of placements) {
        const child = grid.slice();
        const childLine = new Int8Array(p.height);
        for (let r = 0; r < p.height; r++) childLine[r] = child[r * p.width + c]!;
        applyMaskToLine(childLine, pl.filled);
        const seed: Seed = { rows: [], cols: [c] };
        for (let r = 0; r < p.height; r++) {
          if (child[r * p.width + c] !== childLine[r]) {
            child[r * p.width + c] = childLine[r]!;
            seed.rows.push(r);
          }
        }
        if (dfs(s, child, seed)) {
          grid.set(child);
          return true;
        }
        if (s.exhausted) return false;
      }
      return false;
    }
  }
  const pick = pickBranchCell(line, p.cols[c]!);
  if (pick === null) return false;
  const order = pick.firstValue === 1 ? [1, 0] : [0, 1];
  for (const value of order) {
    const child = grid.slice();
    child[pick.cell * p.width + c] = value;
    if (dfs(s, child, { rows: [pick.cell], cols: [c] })) {
      grid.set(child);
      return true;
    }
    if (s.exhausted) return false;
  }
  return false;
}

function dfs(s: SearchState, grid: Int8Array, seed: Seed | null): boolean {
  let currentSeed = seed;
  for (;;) {
    if (s.nodes >= s.budget) {
      s.exhausted = true;
      return false;
    }
    s.nodes++;
    const status = propagate(s.p, grid, s.line, currentSeed);
    if (status === 'contradiction') return false;
    if (status === 'solved') return true;
    noteBest(s, grid);
    const pr = fullProbe(s, grid);
    if (pr.result === 'solved') return true;
    if (pr.result === 'contradiction') return false;
    if (pr.result === 'exhausted') return false;
    if (pr.result === 'progress') {
      currentSeed = pr.seed;
      continue;
    }
    return branch(s, grid);
  }
}

/**
 * Complete a partial grid greedily: walk the lines of one direction in
 * order, and for each line pick the placement consistent with the known
 * cells that agrees most with the known cells of the crossing lines.
 * Tries rows-first and columns-first and keeps the better completion.
 */
export function completeGrid(p: Puzzle, partial: Int8Array): Int8Array {
  const complete = (rowsFirst: boolean): Int8Array => {
    const grid = partial.slice();
    const line = new Int8Array(Math.max(p.width, p.height));
    const runDirection = (
      count: number,
      getClue: (i: number) => number[],
      getLen: () => number,
      read: (i: number, t: number) => number,
      write: (i: number, t: number, v: number) => void,
    ): void => {
      for (let i = 0; i < count; i++) {
        const n = getLen();
        for (let t = 0; t < n; t++) line[t] = read(i, t);
        const clue = getClue(i);
        const placements = enumeratePlacements(
          line.subarray(0, n),
          clue,
          400,
        );
        if (placements === null || placements.length === 0) {
          // No placement fits the known cells: fill the line's unknowns
          // empty; the checker will judge the rest.
          for (let t = 0; t < n; t++) {
            if (read(i, t) === -1) write(i, t, 0);
          }
          continue;
        }
        // Score each placement by agreement with the crossing known cells.
        let bestScore = -1;
        let bestMask: bigint = placements[0]!.filled;
        const full = fullMask(n);
        for (const pl of placements) {
          let score = 0;
          const filled = pl.filled;
          const empty = (~filled) & full;
          for (let t = 0; t < n; t++) {
            const v = read(i, t);
            if (v === 1 && ((filled >> BigInt(t)) & 1n) === 1n) score++;
            else if (v === 0 && ((empty >> BigInt(t)) & 1n) === 1n) score++;
          }
          if (score > bestScore) {
            bestScore = score;
            bestMask = filled;
          }
        }
        for (let t = 0; t < n; t++) {
          write(i, t, ((bestMask >> BigInt(t)) & 1n) === 1n ? 1 : 0);
        }
      }
    };
    if (rowsFirst) {
      runDirection(
        p.height,
        (r) => p.rows[r]!,
        () => p.width,
        (r, c) => grid[r * p.width + c]!,
        (r, c, v) => {
          grid[r * p.width + c] = v;
        },
      );
      runDirection(
        p.width,
        (c) => p.cols[c]!,
        () => p.height,
        (c, r) => grid[r * p.width + c]!,
        (c, r, v) => {
          grid[r * p.width + c] = v;
        },
      );
    } else {
      runDirection(
        p.width,
        (c) => p.cols[c]!,
        () => p.height,
        (c, r) => grid[r * p.width + c]!,
        (c, r, v) => {
          grid[r * p.width + c] = v;
        },
      );
      runDirection(
        p.height,
        (r) => p.rows[r]!,
        () => p.width,
        (r, c) => grid[r * p.width + c]!,
        (r, c, v) => {
          grid[r * p.width + c] = v;
        },
      );
    }
    // Any cell still unknown (a line had no fitting placement) goes empty.
    for (let i = 0; i < grid.length; i++) if (grid[i] === -1) grid[i] = 0;
    return grid;
  };

  const a = complete(true);
  const b = complete(false);
  const sa = countSatisfied(p, a).total;
  const sb = countSatisfied(p, b).total;
  return sa >= sb ? a : b;
}

/** Solve one puzzle. Always returns a complete grid, solved or best-effort. */
export function solvePuzzle(p: Puzzle, nodeBudget: number): SolveResult {
  return solveFromGrid(p, emptyGrid(p), nodeBudget);
}

/**
 * Solve from a partial grid (cells -1 = unknown, 0/1 = fixed). The search
 * propagates from the fixed cells, so a mostly-fixed grid — for example
 * one built from a near-solution by freeing only its uncertain cells —
 * has far fewer placements per line and a tiny search tree. Returns the
 * solved grid when one is found; otherwise the best-effort completion,
 * with `exhausted` telling whether the budget (rather than a proven
 * contradiction) stopped the search.
 */
export function solveFromGrid(
  p: Puzzle,
  partial: Int8Array,
  nodeBudget: number,
): SolveResult {
  const grid = partial.slice();
  const state: SearchState = {
    p,
    line: new Int8Array(Math.max(p.width, p.height)),
    nodes: 0,
    budget: nodeBudget,
    bestKnown: 0,
    bestGrid: grid.slice(),
    exhausted: false,
  };
  const solved = dfs(state, grid, null);
  if (solved) {
    return {
      grid,
      solved: true,
      nodes: state.nodes,
      fallback: false,
      exhausted: false,
    };
  }
  const best = state.bestKnown > 0 ? state.bestGrid : grid;
  const completed = completeGrid(p, best);
  return {
    grid: completed,
    solved: false,
    nodes: state.nodes,
    fallback: true,
    exhausted: state.exhausted,
  };
}
