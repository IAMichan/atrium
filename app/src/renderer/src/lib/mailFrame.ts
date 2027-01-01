import { base64 } from '@shared/office/zip'
import type { AtriumClient } from '@/api/client'

const PICTURE = /^image\/(png|jpeg|gif|webp|bmp|avif)$/
/** The pictures inside one mail together. */
const MAX_PICTURES = 30 * 1024 * 1024

/**
 * The HTML of a mail for a frame in the browser version. Its own pictures are on the computer, where
 * that frame cannot come, so they go into the HTML.
 */
export async function mailHtml(client: AtriumClient, id: string, dark = ''): Promise<string> {
  const html = await client.mail.frame(id, dark)
  // Only files of this very mail.
  const own = `/v1/mail/messages/${encodeURIComponent(id)}/files/`
  const address = new RegExp(
    `https?://[^/"'\\s<>()]*${own.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^?"'\\s<>()&]+)\\?token=[^"'\\s<>()&]*`,
    'g',
  )
  const parts = [...new Set([...html.matchAll(address)].map((m) => m[1]!))]
  const pictures = new Map<string, string>()
  let left = MAX_PICTURES
  // Bound concurrent downloads and allocate buffers only for pictures that fit, in mail order.
  const batchSize = 4
  for (let at = 0; at < parts.length && left > 0; at += batchSize) {
    const batch = parts.slice(at, at + batchSize)
    const files = await Promise.all(
      batch.map((part) => client.mail.file(id, decodeURIComponent(part)).catch(() => null)),
    )
    for (const [i, blob] of files.entries()) {
      if (!blob || !PICTURE.test(blob.type) || blob.size > left) continue
      left -= blob.size
      const data = base64(new Uint8Array(await blob.arrayBuffer()))
      pictures.set(batch[i]!, `data:${blob.type};base64,${data}`)
    }
  }
  return html.replace(address, (_, part: string) => pictures.get(part) ?? 'data:,')
}
