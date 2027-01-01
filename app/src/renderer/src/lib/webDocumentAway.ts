import { dateLocale, td } from './i18n'
import DocumentWorker from './webDocument.worker?worker'

export interface DocumentAsk {
  blob: Blob
  name: string
  locale: string
}
export type DocumentReply = { html: string } | { error: string }

/** As long as the app gives it (main/office/render.ts). */
const PATIENCE_MS = 20_000

/**
 * The HTML of a document, read away from the page: a file that is made to take forever stops itself
 * and not Atrium. `start` is there for the tests.
 */
export function readDocumentAway(
  blob: Blob,
  name: string,
  start: () => Worker = () => new DocumentWorker(),
): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = start()
    const end = (then: () => void): void => {
      clearTimeout(timer)
      worker.terminate()
      then()
    }
    const fail = (why: string): void => end(() => reject(new Error(why)))
    const timer = setTimeout(() => fail('Atrium cannot show this file.'), PATIENCE_MS)
    worker.onerror = () => fail('Atrium cannot show this file.')
    worker.onmessage = ({ data }: MessageEvent<DocumentReply>) =>
      'error' in data ? fail(td(data.error)) : end(() => resolve(data.html))
    worker.postMessage({ blob, name, locale: dateLocale } satisfies DocumentAsk)
  })
}
