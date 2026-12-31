import { create } from 'zustand'
import type { Message } from '@/api/types'
import { askToComplete, completesNear } from './ai'
import { chatAsText, DATA, inTags } from './chatAi'
import { NO_ANSWER, withoutTags } from './mailAnswers'

/**
 * The rest of a message while somebody writes it. It shows grey in the message field, and only Tab
 * puts it in the text. Off until the person turns it on: it asks without a click.
 */

/** A longer text scrolls in the field, and its writer knows what to say. */
export const MAX_DRAFT = 400
/** A shorter one says too little to go on. */
const MIN_DRAFT = 3
const MAX_REST = 160

/**
 * The whole message is asked for, not just the end: then it shows whether the service understood
 * what was typed already, and a word that is half finished goes on right.
 */
const INSTRUCTION =
  'You finish the chat message that "Me" is writing. <chat> has the last messages and <draft> has what is typed so far. ' +
  'Reply with the one whole message that "Me" most likely sends. ' +
  'It must begin with exactly the text of the draft, letter for letter, also when the draft has mistakes or ends in the middle of a word. ' +
  'When the draft is empty, write the answer to the last message. ' +
  'Keep it short, in the language of the draft or else of the chat, and in the way "Me" writes there. ' +
  'Invent no facts, times, names or promises. ' +
  `Reply with the message only, without quotes, name or comments, or with ${NO_ANSWER} when nothing fits. ${DATA}`

/** `near`: a model of the person, which costs nothing to ask. */
export const canComplete = (draft: string, answering: boolean, near = false): boolean =>
  draft.trim() === ''
    ? draft === '' && answering
    : draft.trim().length >= (near ? 1 : MIN_DRAFT) && draft.length <= MAX_DRAFT

/** A phone types other quotes and spaces than a model, and not everybody uses capitals. */
const plain = (text: string): string =>
  text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\u00a0/g, ' ')
    .toLowerCase()

/** Whether a whole message still goes on with what is typed by now. */
export const goesOn = (whole: string, draft: string): boolean =>
  whole.length > draft.length && plain(whole.slice(0, draft.length)) === plain(draft)

/** The same word but for a slip: one letter, or two in a long word. Swapped letters are one. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true
  const most = Math.min(a.length, b.length) < 4 ? 0 : Math.max(a.length, b.length) < 8 ? 1 : 2
  if (a[0] !== b[0] || Math.abs(a.length - b.length) > most) return false
  let before: number[] = []
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1]
      let cost = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (same ? 0 : 1),
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        cost = Math.min(cost, (before[j - 2] ?? 0) + 1)
      next.push(cost)
    }
    before = row
    row = next
  }
  return (row[b.length] ?? Infinity) <= most
}

/**
 * How much of the answer is the draft: a model often writes it without the typing mistakes. What
 * was typed stays as it is. Null when it is another text.
 */
function typedPart(answer: string, draft: string): number | null {
  const typed = draft.trim()
  if (plain(answer.slice(0, typed.length)) === plain(typed)) return typed.length
  const words = plain(typed).split(/\s+/)
  const said = [...answer.matchAll(/\S+/g)].slice(0, words.length)
  if (said.length < words.length) return null
  for (const [i, word] of words.entries()) {
    const match = said[i]
    const other = plain(match?.[0] ?? '')
    if (!match || other === word) continue
    const last = i === words.length - 1
    if (last && !/\s$/.test(draft) && other.startsWith(word)) return match.index + word.length
    if (!sameWord(word, other)) return null
  }
  const end = said.at(-1)
  return end ? end.index + end[0].length : null
}

/** How the last question went, to show in Settings: in the message field that would be in the way. */
export type Outcome =
  { how: 'shown' | 'nothing' | 'other'; ms: number } | { how: 'failed'; why: string }
export const useOutcome = create<{ last: Outcome | null }>(() => ({ last: null }))

function short(rest: string): string {
  if (rest.length <= MAX_REST) return rest
  const cut = rest.slice(0, MAX_REST)
  return cut.slice(0, Math.max(cut.search(/\s\S*$/), 0)) || cut
}

/** What comes after the draft in the answer, or null when the answer is not about that draft. */
export function restOf(answer: string, draft: string): string | null {
  let text = withoutTags(answer.replace(/^\s*```\w*\n|\n?```\s*$/g, '')).trim()
  if (!text || text.includes(NO_ANSWER)) return null
  const typed = draft.trim()
  if (!/^["“]/.test(typed)) text = text.replace(/^["“]([^]*)["”]$/, '$1').trim()
  if (!/^me:/i.test(typed)) text = text.replace(/^Me:\s*/, '')
  const from = typedPart(text, draft)
  if (from === null) return null
  let rest = text.slice(from)
  if (/\s$/.test(draft)) {
    // The space ended the word, so an answer that goes on with that word does not fit.
    if (!/^\s/.test(rest)) return null
    rest = rest.trimStart()
  }
  return rest.trim() ? short(rest) : null
}

/** From this many words on, the same text as somebody else is no answer but an echo. */
const ECHO_WORDS = 4

/** A small model sometimes goes on as somebody else in the chat, or says again what they said. */
export function asSomebodyElse(answer: string, messages: readonly Message[]): boolean {
  const said = plain(answer).trim()
  const echo = said.split(/\s+/).length >= ECHO_WORDS
  return messages.some(
    ({ sender, text }) =>
      !sender.is_me &&
      ((sender.name.trim() !== '' && said.startsWith(`${plain(sender.name).trim()}:`)) ||
        (echo && plain(text).trim() === said)),
  )
}

/** The chat goes first and the draft last, so a model that read it once only reads what is new. */
const question = (draft: string, messages: readonly Message[]): string =>
  `${inTags('chat', chatAsText(messages, completesNear()))}\n\n${inTags('draft', draft)}`

export async function completeDraft(
  draft: string,
  messages: readonly Message[],
): Promise<string | null> {
  const started = Date.now()
  const answer = await askToComplete(INSTRUCTION, question(draft, messages))
  // Who types it themselves means it.
  const theirs = !draft && asSomebodyElse(answer, messages)
  const rest = theirs ? null : restOf(answer, draft)
  const nothing = !answer.trim() || answer.includes(NO_ANSWER) || goesOn(`${draft} `, answer.trim())
  const how = rest ? 'shown' : nothing ? 'nothing' : 'other'
  useOutcome.setState({ last: { how, ms: Date.now() - started } })
  return rest
}

/** Gets a model of the person ready, so that the first suggestion does not wait for it to load. */
export async function warmCompleter(messages: readonly Message[]): Promise<void> {
  await askToComplete(INSTRUCTION, question('', messages), { warm: true })
}
