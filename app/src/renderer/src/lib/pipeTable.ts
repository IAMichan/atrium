/** A stretch of a formatted text: plain words, the end of a line, or something else such as a link. */
export type Piece<T> = { text: string } | { end: true } | { node: T }

export interface PipeTable<T> {
  head: Piece<T>[][]
  rows: Piece<T>[][][]
}

/** A cell of the line under the names of the columns. */
const RULE = /^:?-+:?$/
/** More than this is not for reading, and a few letters can ask for millions of empty cells. */
const MAX_COLUMNS = 60
const MAX_CELLS = 6000

/** The text of a line, with something that has no bars in the place of a link. */
const written = <T>(line: Piece<T>[]): string =>
  line.map((p) => ('text' in p ? p.text : '\uFFFC')).join('')

const isRule = <T>(line: Piece<T>[]): boolean => {
  // Cell by cell: one expression for the whole line takes seconds for a long one with many spaces.
  const cells = written(line).trim().split('|')
  if (cells.length < 2) return false
  if (!cells[0]) cells.shift()
  if (!cells.at(-1)) cells.pop()
  return cells.length > 0 && cells.every((cell) => RULE.test(cell.trim()))
}

const isRow = <T>(line: Piece<T>[]): boolean => /^\s*\|.*\|\s*$/s.test(written(line))

/** The cells between the bars. A bar after a backslash belongs to the text. */
function cells<T>(line: Piece<T>[]): Piece<T>[][] {
  const out: Piece<T>[][] = [[]]
  for (const piece of line) {
    if (!('text' in piece)) {
      out.at(-1)?.push(piece)
      continue
    }
    piece.text.split(/(?<!\\)\|/).forEach((part, i) => {
      if (i > 0) out.push([])
      const text = part.replaceAll('\\|', '|')
      if (text.trim()) out.at(-1)?.push({ text })
    })
  }
  // Before the first bar and after the last one is nothing.
  return out.slice(1, -1)
}

/**
 * Finds tables that were written with bars, as in Markdown. Networks without tables, such as Slack in
 * what a bot sends, pass them on as they are. All other lines come back as they were.
 */
export function pipeTables<T>(pieces: Piece<T>[]): (Piece<T> | { table: PipeTable<T> })[] {
  if (!pieces.some((p) => 'text' in p && p.text.includes('|'))) return pieces
  const lines: Piece<T>[][] = [[]]
  for (const piece of pieces) {
    if ('end' in piece) lines.push([])
    else if ('text' in piece)
      piece.text.split('\n').forEach((text, i) => {
        if (i > 0) lines.push([])
        if (text) lines.at(-1)?.push({ text })
      })
    else lines.at(-1)?.push(piece)
  }
  const out: (Piece<T> | { table: PipeTable<T> })[] = []
  let found = false
  // A table is a block: it needs no end of a line before or after it.
  let open = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? []
    const under = lines[i + 1]
    if (under && isRow(line) && isRule(under)) {
      const head = cells(line)
      if (head.length > MAX_COLUMNS) {
        if (open) out.push({ end: true })
        out.push(...line)
        open = true
        continue
      }
      const rows: Piece<T>[][][] = []
      const most = Math.floor(MAX_CELLS / Math.max(1, head.length))
      for (i += 2; i < lines.length && rows.length < most && isRow(lines[i] ?? []); i++) {
        const row = cells(lines[i] ?? [])
        rows.push(head.map((_, at) => row[at] ?? []))
      }
      i--
      out.push({ table: { head, rows } })
      found = true
      open = false
      continue
    }
    if (open) out.push({ end: true })
    out.push(...line)
    open = true
  }
  return found ? out : pieces
}
