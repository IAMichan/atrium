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
  const fetched = await Promise.all(
    parts.map(async (part) => {
      const blob = await client.mail.file(id, decodeURIComponent(part)).catch(() => null)
      if (!blob || !PICTURE.test(blob.type)) return null
      const buf = new Uint8Array(await blob.arrayBuffer())
      return { part, type: blob.type, size: blob.size, buf }
    }),
  )
  const pictures = new Map<string, string>()
  let left = MAX_PICTURES
  for (const item of fetched) {
    if (!item || item.size > left) continue
    left -= item.size
    pictures.set(item.part, `data:${item.type};base64,${base64(item.buf)}`)
  }
  return html.replace(address, (_, part: string) => pictures.get(part) ?? 'data:,')
}
