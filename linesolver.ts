// linesolver.ts — exact line solving by dynamic programming.
//
// A "line" is one row or column: an Int8Array of -1 (unknown), 0 (empty) or
// 1 (filled), plus its block-length clue. Two DP tables are built:
//
//   can[i][j] — the first j blocks can be placed inside the first i cells.
//   suf[i][j] — blocks j..k-1 can be placed inside cells i..n-1.
//
// From them, a cell can be filled exactly when some block can cover it with
// a feasible prefix before it and a feasible suffix after it, and can be
// empty exactly when some split of the blocks fits on either side of it.
// Cells with only one possibility are forced; a line with no feasible
// placement at all is a contradiction.
//
// The same tables also count placements (capped) and drive placement
// enumeration for the search, so the search branches only on placements
// that can still lead to a full solution.

import { filledMaskFromStarts } from './bitmask.ts';

export type LineStatus = 'changed' | 'unchanged' | 'contradiction';

// Scratch tables, reused across calls (line solving is never re-entered).
let canBuf = new Uint8Array(0);
let sufBuf = new Uint8Array(0);
let cntBuf = new Float64Array(0);
let prefEmptyBuf = new Int32Array(0);
let fillableBuf = new Uint8Array(0);

function ensureScratch(n: number, k: number): void {
  const need = (n + 1) * (k + 1);
  if (canBuf.length < need) {
    canBuf = new Uint8Array(need);
    sufBuf = new Uint8Array(need);
    cntBuf = new Float64Array(need);
  }
  if (prefEmptyBuf.length < n + 1) prefEmptyBuf = new Int32Array(n + 1);
  if (fillableBuf.length < n) fillableBuf = new Uint8Array(n);
}

interface LineDP {
  n: number;
  k: number;
  w: number; // k + 1, the row stride of the tables
  prefEmpty: Int32Array; // prefEmpty[i] = empty cells among line[0..i-1]
}

/** Build the can/suf tables for a line and return the shared scratch. */
function computeDP(line: Int8Array, clue: number[]): LineDP {
  const n = line.length;
  const k = clue.length;
  const w = k + 1;
  ensureScratch(n, k);
  const can = canBuf;
  const suf = sufBuf;
  const size = (n + 1) * w;
  can.fill(0, 0, size);
  suf.fill(0, 0, size);

  const prefEmpty = prefEmptyBuf.subarray(0, n + 1);
  for (let i = 0; i < n; i++) {
    prefEmpty[i + 1] = prefEmpty[i]! + (line[i] === 0 ? 1 : 0);
  }

  // can[i][j]: first j blocks inside first i cells.
  can[0 * w + 0] = 1;
  for (let i = 1; i <= n; i++) {
    can[i * w + 0] = can[(i - 1) * w + 0] && line[i - 1] !== 1 ? 1 : 0;
  }
  for (let j = 1; j <= k; j++) {
    const L = clue[j - 1]!;
    for (let i = 1; i <= n; i++) {
      let v = 0;
      if (can[(i - 1) * w + j] && line[i - 1] !== 1) v = 1;
      if (v === 0 && i >= L && prefEmpty[i] - prefEmpty[i - L] === 0) {
        if (i - L === 0) {
          if (j - 1 === 0) v = 1;
        } else if (can[(i - L - 1) * w + (j - 1)] && line[i - L - 1] !== 1) {
          v = 1;
        }
      }
      can[i * w + j] = v;
    }
  }

  // suf[i][j]: blocks j..k-1 inside cells i..n-1.
  suf[n * w + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    suf[i * w + k] = suf[(i + 1) * w + k] && line[i] !== 1 ? 1 : 0;
  }
  for (let j = k - 1; j >= 0; j--) {
    const L = clue[j]!;
    for (let i = n - 1; i >= 0; i--) {
      let v = 0;
      if (suf[(i + 1) * w + j] && line[i] !== 1) v = 1;
      if (v === 0 && i + L <= n && prefEmpty[i + L] - prefEmpty[i] === 0) {
        if (i + L === n) {
          if (j + 1 === k) v = 1;
        } else if (suf[(i + L + 1) * w + (j + 1)] && line[i + L] !== 1) {
          v = 1;
        }
      }
      suf[i * w + j] = v;
    }
  }

  return { n, k, w, prefEmpty };
}

/**
 * Can block j start at cell s, given the DP tables? That is: its cells are
 * all fillable, a feasible prefix fits before it (with the separating empty
 * cell) and a feasible suffix fits after it.
 */
function blockFeasible(
  dp: LineDP,
  line: Int8Array,
  clue: number[],
  j: number,
  s: number,
): boolean {
  const { n, k, w, prefEmpty } = dp;
  const L = clue[j]!;
  if (s < 0 || s + L > n) return false;
  if (prefEmpty[s + L] - prefEmpty[s] !== 0) return false;
  const preOk =
    s === 0 ? j === 0 : canBuf[(s - 1) * w + j] === 1 && line[s - 1] !== 1;
  if (!preOk) return false;
  const sufOk =
    s + L === n
      ? j + 1 === k
      : sufBuf[(s + L + 1) * w + (j + 1)] === 1 && line[s + L] !== 1;
  return sufOk;
}

/**
 * Solve one line in place. Forces every cell that has only one possible
 * value across all placements consistent with the known cells.
 */
export function solveLine(line: Int8Array, clue: number[]): LineStatus {
  const dp = computeDP(line, clue);
  const { n, k, w } = dp;
  if (canBuf[n * w + k] !== 1) return 'contradiction';

  // fillable[p] — some feasible block covers cell p. The block-feasibility
  // test is inlined here (rather than a call per (block, start) pair)
  // because this is the hottest loop of the whole solver.
  const fillable = fillableBuf.subarray(0, n);
  fillable.fill(0);
  for (let j = 0; j < k; j++) {
    const L = clue[j]!;
    for (let s = 0; s + L <= n; s++) {
      if (dp.prefEmpty[s + L] - dp.prefEmpty[s] !== 0) continue;
      const preOk =
        s === 0
          ? j === 0
          : canBuf[(s - 1) * w + j] === 1 && line[s - 1] !== 1;
      if (!preOk) continue;
      const sufOk =
        s + L === n
          ? j + 1 === k
          : sufBuf[(s + L + 1) * w + (j + 1)] === 1 && line[s + L] !== 1;
      if (!sufOk) continue;
      for (let t = s; t < s + L; t++) fillable[t] = 1;
    }
  }

  let changed = false;
  for (let p = 0; p < n; p++) {
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (canBuf[p * w + j] === 1 && sufBuf[(p + 1) * w + j] === 1) {
        canEmpty = true;
        break;
      }
    }
    const canFill = fillable[p] === 1;
    const v = line[p]!;
    if (v === -1) {
      if (canFill && !canEmpty) {
        line[p] = 1;
        changed = true;
      } else if (!canFill && canEmpty) {
        line[p] = 0;
        changed = true;
      } else if (!canFill && !canEmpty) {
        return 'contradiction';
      }
    } else if (v === 1 && !canFill) {
      return 'contradiction';
    } else if (v === 0 && !canEmpty) {
      return 'contradiction';
    }
  }
  return changed ? 'changed' : 'unchanged';
}

/** Count the placements consistent with the known cells, capped at `cap`. */
export function countPlacements(
  line: Int8Array,
  clue: number[],
  cap: number,
): number {
  const n = line.length;
  const k = clue.length;
  const w = k + 1;
  ensureScratch(n, k);
  const cnt = cntBuf;
  const size = (n + 1) * w;
  cnt.fill(0, 0, size);

  const prefEmpty = prefEmptyBuf.subarray(0, n + 1);
  for (let i = 0; i < n; i++) {
    prefEmpty[i + 1] = prefEmpty[i]! + (line[i] === 0 ? 1 : 0);
  }

  cnt[0 * w + 0] = 1;
  for (let i = 1; i <= n; i++) {
    cnt[i * w + 0] = line[i - 1] !== 1 ? cnt[(i - 1) * w + 0]! : 0;
  }
  for (let j = 1; j <= k; j++) {
    const L = clue[j - 1]!;
    for (let i = 1; i <= n; i++) {
      let v = 0;
      if (line[i - 1] !== 1) v += cnt[(i - 1) * w + j]!;
      if (i >= L && prefEmpty[i] - prefEmpty[i - L] === 0) {
        if (i - L === 0) {
          if (j - 1 === 0) v += 1;
        } else if (line[i - L - 1] !== 1) {
          v += cnt[(i - L - 1) * w + (j - 1)]!;
        }
      }
      cnt[i * w + j] = v > cap ? cap : v;
    }
  }
  return cnt[n * w + k]!;
}

export interface Placement {
  starts: number[];
  filled: bigint;
}

/**
 * Enumerate every placement of the line consistent with the known cells,
 * in deterministic (lexicographic by block start) order. Returns null when
 * the count exceeds `maxCount`, so the caller can fall back to branching
 * on a single cell instead of enumerating an explosion of placements.
 */
export function enumeratePlacements(
  line: Int8Array,
  clue: number[],
  maxCount: number,
): Placement[] | null {
  const dp = computeDP(line, clue);
  const { n, k, w } = dp;
  if (canBuf[n * w + k] !== 1) return [];
  const out: Placement[] = [];
  const starts: number[] = [];
  let overflow = false;

  const rec = (j: number, minStart: number): void => {
    if (overflow) return;
    if (out.length >= maxCount) {
      overflow = true;
      return;
    }
    if (j === k) {
      out.push({
        starts: starts.slice(),
        filled: filledMaskFromStarts(starts, clue),
      });
      return;
    }
    const L = clue[j]!;
    for (let s = minStart; s + L <= n; s++) {
      if (!blockFeasible(dp, line, clue, j, s)) continue;
      starts.push(s);
      rec(j + 1, s + L + 1);
      starts.pop();
      if (overflow) return;
    }
  };

  rec(0, 0);
  if (overflow) return null;
  return out;
}
