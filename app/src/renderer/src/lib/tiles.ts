/** How many tiles stand beside each other, so that the last row is not left with only one. */
export const tileColumns = (count: number): 3 | 4 =>
  count < 4 || count === 5 || count % 3 === 0 ? 3 : 4

/**
 * The tile an arrow key goes to, or null for another key. -1 is what comes before the tiles, and
 * `count` what comes after them.
 */
export function tileTo(key: string, at: number, count: number, columns: number): number | null {
  if (key === 'ArrowLeft') return at - 1
  if (key === 'ArrowRight') return at + 1
  if (key === 'ArrowUp') return Math.max(at - columns, -1)
  if (key !== 'ArrowDown') return null
  const lastRow = Math.floor(at / columns) === Math.floor((count - 1) / columns)
  // From above a gap in the last row it goes to the last tile.
  return lastRow ? count : Math.min(at + columns, count - 1)
}
