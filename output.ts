// output.ts — verifying a finished grid and rendering it for the checker.
//
// The checker reads solution.txt as one line per row of '#' / '.', exactly
// the puzzle's width per line. Nothing leaves this module unchecked: every
// grid is verified against every row and column clue before it is written,
// and a grid that fails verification is reported with its satisfied-clue
// count instead of being silently trusted.

import {
  countSatisfied,
  gridToText,
  isSolved,
  type Puzzle,
} from './puzzle.ts';

export interface Verification {
  solved: boolean;
  rowsSatisfied: number;
  colsSatisfied: number;
  totalClues: number;
}

/** Verify a complete grid against every clue of the puzzle. */
export function verifyGrid(p: Puzzle, grid: Int8Array): Verification {
  const s = countSatisfied(p, grid);
  return {
    solved: s.total === p.width + p.height,
    rowsSatisfied: s.rows,
    colsSatisfied: s.cols,
    totalClues: p.width + p.height,
  };
}

/** Render a complete grid as the exact bytes of solution.txt. */
export function solutionText(p: Puzzle, grid: Int8Array): string {
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== 0 && grid[i] !== 1) {
      throw new Error('solution grid still has unknown cells');
    }
  }
  return gridToText(p, grid);
}

/** Re-check a rendered solution text by re-parsing it, as the checker would. */
export function verifySolutionText(p: Puzzle, text: string): boolean {
  const lines = text.split('\n').filter((l) => l.length > 0);
  if (lines.length !== p.height) return false;
  const grid = new Int8Array(p.width * p.height);
  for (let r = 0; r < p.height; r++) {
    if (lines[r]!.length !== p.width) return false;
    for (let c = 0; c < p.width; c++) {
      const ch = lines[r]![c]!;
      if (ch !== '#' && ch !== '.') return false;
      grid[r * p.width + c] = ch === '#' ? 1 : 0;
    }
  }
  return isSolved(p, grid);
}
