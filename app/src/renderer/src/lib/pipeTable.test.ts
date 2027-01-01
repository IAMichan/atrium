import { describe, expect, it } from 'vitest'
import { pipeTables, type Piece } from './pipeTable'

const end = { end: true } as const
const text = (value: string): Piece<string> => ({ text: value })

describe('pipeTables', () => {
  it('is quick with a text that is made to be slow', () => {
    const start = Date.now()
    pipeTables([text(`| a |\n${' '.repeat(100_000)}|x`)])
    pipeTables([text(`| a |\n|-${' '.repeat(100_000)}x|`)])
    expect(Date.now() - start).toBeLessThan(1000)
  })
  it('makes no millions of empty cells out of a few letters', () => {
    const rule = '\n|-|\n'
    const wide = [text(`|${'a|'.repeat(10_000)}${rule}${'||\n'.repeat(10_000)}`)]
    expect(pipeTables<string>(wide).some((p) => 'table' in p)).toBe(false)
    const long = pipeTables<string>([text(`|${'a|'.repeat(50)}${rule}${'||\n'.repeat(10_000)}`)])
    const tables = long.flatMap((p) => ('table' in p ? [p.table] : []))
    expect(tables).toHaveLength(1)
    expect(tables[0]!.rows).toHaveLength(120)
  })
  it('makes a table of lines with bars', () => {
    expect(
      pipeTables([
        text('Update:'),
        end,
        text('| Package | From |'),
        end,
        text('| ------- | :--: |'),
        end,
        text('| react | 19.3.0 |'),
        end,
        text('Done'),
      ]),
    ).toEqual([
      text('Update:'),
      {
        table: {
          head: [[text(' Package ')], [text(' From ')]],
          rows: [[[text(' react ')], [text(' 19.3.0 ')]]],
        },
      },
      text('Done'),
    ])
  })

  it('keeps links in a cell and fills up a short row', () => {
    const [found] = pipeTables<string>([
      text('| A | B |\n| - | - |\n| '),
      { node: 'link' },
      text(' |\n| a \\| b | c | too many |'),
    ])
    expect(found).toEqual({
      table: {
        head: [[text(' A ')], [text(' B ')]],
        rows: [
          [[{ node: 'link' }], []],
          [[text(' a | b ')], [text(' c ')]],
        ],
      },
    })
  })

  it('leaves other lines with bars alone', () => {
    for (const pieces of [
      [text('one | two'), end, text('three')],
      [text('| only a row |')],
      [text('a | b'), end, text('---'), end, text('c')],
    ])
      expect(pipeTables(pieces)).toBe(pieces)
  })

  it('knows the line under the names in the same way as before, and soon for a long line', () => {
    const old = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
    const signs = ['|', '-', ':', ' ', 'x']
    for (let n = 0; n < signs.length ** 6; n++) {
      let rule = ''
      for (let left = n; left > 0; left = Math.floor(left / signs.length))
        rule += signs[left % signs.length]
      const found = pipeTables([text(`| A |\n${rule}`)]).some((p) => 'table' in p)
      if (found !== (rule.includes('|') && old.test(rule))) expect(rule).toBe('the same')
    }
    const began = performance.now()
    for (const long of [
      ' '.repeat(65_000),
      '-'.repeat(65_000),
      '|'.repeat(65_000),
      '|- '.repeat(20_000),
    ])
      expect(pipeTables([text(`| A |\n|-${long}x`)]).some((p) => 'table' in p)).toBe(false)
    expect(performance.now() - began).toBeLessThan(1000)
  })
})
