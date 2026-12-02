// bitmask.ts — BigInt bitmask utilities for lines and placements.
//
// A line of at most 70 cells fits in one BigInt: bit i (counting from the
// line's first cell) is 1 exactly when that cell is filled. Placements are
// carried as masks so applying one, intersecting several, or testing one
// against the known cells is a couple of BigInt operations instead of a loop.

/** The mask with the lowest n bits set (cells 0..n-1). */
export function fullMask(n: number): bigint {
  return (1n << BigInt(n)) - 1n;
}

/** Filled-cell mask of a placement given its block start positions. */
export function filledMaskFromStarts(starts: number[], clue: number[]): bigint {
  let m = 0n;
  for (let j = 0; j < starts.length; j++) {
    for (let k = 0; k < clue[j]!; k++) {
      m |= 1n << BigInt(starts[j]! + k);
    }
  }
  return m;
}

/** Split a line's known cells into a filled mask and an empty mask. */
export function lineMasks(line: Int8Array): { filled: bigint; empty: bigint } {
  let filled = 0n;
  let empty = 0n;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === 1) filled |= 1n << BigInt(i);
    else if (line[i] === 0) empty |= 1n << BigInt(i);
  }
  return { filled, empty };
}

/** True when a placement mask agrees with every known cell of the line. */
export function placementFitsLine(
  filledMask: bigint,
  line: Int8Array,
): boolean {
  const { filled, empty } = lineMasks(line);
  if ((filledMask & filled) !== filled) return false;
  if ((filledMask & empty) !== 0n) return false;
  return true;
}

/** Write a placement into a line: filled bits become 1, the rest 0. */
export function applyMaskToLine(
  line: Int8Array,
  filledMask: bigint,
): void {
  for (let i = 0; i < line.length; i++) {
    line[i] = (filledMask >> BigInt(i)) & 1n ? 1 : 0;
  }
}

/** Number of set bits in a mask. */
export function popcount(m: bigint): number {
  let n = 0;
  while (m !== 0n) {
    n += Number(m & 1n);
    m >>= 1n;
  }
  return n;
}

/** Mask of the cells where two placements agree on "filled". */
export function agreedFilled(a: bigint, b: bigint): bigint {
  return a & b;
}
