// puzzle.ts — the puzzle model: parsing puzzle.txt, clue storage, grid helpers.
//
// A puzzle is a width, a height, one block-length clue per row (top to bottom)
// and one per column (left to right). An empty clue is the empty list.
// A grid is a flat Int8Array of width*height cells, row-major, with values
// -1 = unknown, 0 = empty, 1 = filled. A finished grid holds only 0 and 1.

export interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

/** Parse the text of a puzzle.txt file. */
export function parsePuzzle(text: string): Puzzle {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const head = lines[0]!.split(/\s+/).map(Number);
  const width = head[0]!;
  const height = head[1]!;
  const parseClue = (s: string): number[] =>
    s === '0' ? [] : s.split(/\s+/).map(Number);
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let r = 0; r < height; r++) rows.push(parseClue(lines[1 + r]!));
  for (let c = 0; c < width; c++) cols.push(parseClue(lines[1 + height + c]!));
  return { width, height, rows, cols };
}

/** A fresh grid with every cell unknown. */
export function emptyGrid(p: Puzzle): Int8Array {
  return new Int8Array(p.width * p.height).fill(-1);
}

/** Count the cells whose value is already known (0 or 1). */
export function knownCount(grid: Int8Array): number {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] !== -1) n++;
  return n;
}

/** Do the filled runs of a fully-known line match its clue? */
export function lineMatchesClue(cells: ArrayLike<number>, clue: number[]): boolean {
  let run = 0;
  let ci = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === 1) {
      run++;
    } else if (run > 0) {
      if (ci >= clue.length || clue[ci] !== run) return false;
      ci++;
      run = 0;
    }
  }
  if (run > 0) {
    if (ci >= clue.length || clue[ci] !== run) return false;
    ci++;
  }
  return ci === clue.length;
}

/** How many row clues and column clues does a fully-known grid satisfy? */
export function countSatisfied(
  p: Puzzle,
  grid: Int8Array,
): { rows: number; cols: number; total: number } {
  let rows = 0;
  let cols = 0;
  const line = new Int8Array(Math.max(p.width, p.height));
  for (let r = 0; r < p.height; r++) {
    for (let c = 0; c < p.width; c++) line[c] = grid[r * p.width + c]!;
    if (lineMatchesClue(line.subarray(0, p.width), p.rows[r]!)) rows++;
  }
  for (let c = 0; c < p.width; c++) {
    for (let r = 0; r < p.height; r++) line[r] = grid[r * p.width + c]!;
    if (lineMatchesClue(line.subarray(0, p.height), p.cols[c]!)) cols++;
  }
  return { rows, cols, total: rows + cols };
}

/** True when a fully-known grid satisfies every row and column clue. */
export function isSolved(p: Puzzle, grid: Int8Array): boolean {
  const s = countSatisfied(p, grid);
  return s.total === p.width + p.height;
}

/** Render a fully-known grid as the solution.txt text. */
export function gridToText(p: Puzzle, grid: Int8Array): string {
  const out: string[] = [];
  for (let r = 0; r < p.height; r++) {
    let s = '';
    for (let c = 0; c < p.width; c++) {
      s += grid[r * p.width + c] === 1 ? '#' : '.';
    }
    out.push(s);
  }
  return out.join('\n') + '\n';
}
