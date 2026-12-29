const SUM = /(?:^|\s)([\d.,]+(?:\s*[-+×x*:/÷]\s*[\d.,]+)+)\s*=\s*$/

/** The answer when a text ends in a sum, such as "12×4=". Null when it does not, or is no number. */
export function answerOf(text: string, locale: string): string | null {
  const sum = SUM.exec(text)?.[1]
  if (!sum) return null
  // 1.234,50 or 1,234.50, by how this language writes a half.
  const comma = (0.5).toLocaleString(locale).includes(',')
  const [group, point] = comma ? ['.', ','] : [',', '.']
  const parts = sum.replace(/\s/g, '').match(/[\d.,]+|[-+×x*:/÷]/g) ?? []
  const number = (part = ''): number => Number(part.split(group).join('').split(point).join('.'))
  const terms = [number(parts[0])]
  for (let i = 1; i < parts.length; i += 2) {
    const sign = parts[i]!
    const value = number(parts[i + 1])
    if ('×x*'.includes(sign)) terms.push(terms.pop()! * value)
    else if (':/÷'.includes(sign)) terms.push(terms.pop()! / value)
    else terms.push(sign === '-' ? -value : value)
  }
  const answer = terms.reduce((a, b) => a + b, 0)
  if (!Number.isFinite(answer)) return null
  return answer.toLocaleString(locale, { maximumFractionDigits: 6 })
}
