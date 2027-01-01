import { readDocument } from './webDocument'
import type { DocumentAsk, DocumentReply } from './webDocumentAway'

/** Reads one document that somebody sent. The page stops it when it takes too long. */
self.addEventListener('message', ({ data }: MessageEvent<DocumentAsk>) => {
  const say = (reply: DocumentReply): void => self.postMessage(reply)
  readDocument(data.blob, data.name, data.locale).then(
    (html) => say({ html }),
    (e: unknown) => say({ error: e instanceof Error ? e.message : String(e) }),
  )
})
