const DAY_MS = 86_400_000
const NL = 'zondag maandag dinsdag woensdag donderdag vrijdag zaterdag'.split(' ')
const EN = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ')
const NEXT_WEEK = /\b(volgende week|next week)\s+$/i

/** The day with its date: "vrijdag" becomes "vrijdag 2 januari". Null when it is no day. */
export function dateOf(word: string, before: string, now = new Date()): string | null {
  const key = word.toLowerCase()
  const dutch = NL.includes(key)
  const day = (dutch ? NL : EN).indexOf(key)
  if (day < 0) return null
  // On a Friday, "Friday" is the next one: today you would say "today".
  let days = (day - now.getDay() + 7) % 7 || 7
  if (NEXT_WEEK.test(before)) {
    const toMonday = (8 - now.getDay()) % 7 || 7
    days = toMonday + ((day + 6) % 7)
  }
  const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)
  const date = new Date(noon.getTime() + days * DAY_MS)
  const month = date.toLocaleDateString(dutch ? 'nl-NL' : 'en-GB', { month: 'long' })
  return `${word} ${date.getDate()} ${month}`
}
