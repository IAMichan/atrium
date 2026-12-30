import { readLearned, saveLearned, useForgotten } from './options'
import { Words, type WordList } from './words'

const SAVE_MS = 1500

/** One for all fields: it takes megabytes. */
export const words = new Words()

let loading: Promise<unknown> | null = null
const breathe = (): Promise<void> => new Promise((done) => setTimeout(done))

async function load(): Promise<void> {
  const lists = await Promise.all([import('./data/nl.json'), import('./data/en.json')])
  await breathe()
  for (const _ of words.loading(lists.map((l) => l.default as unknown as WordList))) await breathe()
  words.useLearned(readLearned())
  for (const _ of words.warmingUp()) await breathe()
}

/** Only for somebody who types with it. It types without them until they are there. */
export const loadWords = (): Promise<unknown> =>
  (loading ??= load().catch(() => {
    loading = null // The next time tries again.
  }))

let saving: ReturnType<typeof setTimeout> | undefined
export function keepLearned(): void {
  clearTimeout(saving)
  saving = setTimeout(() => saveLearned(words.learned), SAVE_MS)
}
useForgotten.subscribe(() => {
  clearTimeout(saving)
  words.useLearned({ words: {}, pairs: {} })
})
