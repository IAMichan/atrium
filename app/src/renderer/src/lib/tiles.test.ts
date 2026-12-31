import { describe, expect, it } from 'vitest'
import { tileColumns, tileTo } from './tiles'

describe('tileColumns', () => {
  it('never leaves one tile alone on the last row', () => {
    for (let count = 2; count <= 12; count++) expect(count % tileColumns(count)).not.toBe(1)
  })
})

describe('tileTo', () => {
  it('goes up and down by a row', () => {
    expect(tileTo('ArrowDown', 1, 8, 4)).toBe(5)
    expect(tileTo('ArrowUp', 5, 8, 4)).toBe(1)
  })

  it('goes to the last tile from above a gap', () => {
    expect(tileTo('ArrowDown', 3, 7, 4)).toBe(6)
  })

  it('leaves the tiles at the top and the bottom', () => {
    expect(tileTo('ArrowUp', 2, 8, 4)).toBe(-1)
    expect(tileTo('ArrowDown', 5, 8, 4)).toBe(8)
  })

  it('goes left and right in reading order', () => {
    expect(tileTo('ArrowRight', 3, 8, 4)).toBe(4)
    expect(tileTo('ArrowLeft', 4, 8, 4)).toBe(3)
  })

  it('leaves other keys alone', () => {
    expect(tileTo('Enter', 0, 8, 4)).toBeNull()
  })
})
