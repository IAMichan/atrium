import { td } from '@/lib/i18n'
import { getClient } from '@/api/session'
import type { Attachment } from '@/api/types'
import { fileOf, saveFiles, savesTogether, shareFiles } from '@/lib/saveBlob'
import { useStore } from '@/store'
import type { Toast } from '@/store/types'
import { isPhoneApp } from '@/web/phone'

/**
 * Saves media through the desktop bridge, or as browser downloads when there is none. Answers false
 * when it did not work, which it has then said, or when the person gave up.
 */
export async function saveAttachments(list: Pick<Attachment, 'url' | 'name'>[]): Promise<boolean> {
  const { showToast } = useStore.getState()
  // The desktop side only saves absolute media addresses of the core, not relative ones.
  const files = list.map((a) => ({ url: srcOf(a), name: a.name || 'file' }))
  const bridge = window.atrium
  if (bridge?.saveMedia && !files.some((f) => f.url.startsWith('blob:'))) {
    try {
      const saved = await bridge.saveMedia(files)
      if (saved !== null)
        showToast(saved === 1 ? 'Saved' : `Saved ${saved} files`, { tone: 'done' })
      return true
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
          : ''
      showToast(td(reason) || 'Could not save the file', { tone: 'error' })
      return false
    }
  }
  if (savesTogether()) {
    const get = (): Promise<File[] | null> => getFiles(files)
    const save = async (got: File[] | null): Promise<boolean> => got !== null && saveFiles(got)
    // The share menu of a browser stays open until somebody chose. In the app it opens after this.
    if (isPhoneApp()) return whileSlow(async () => save(await get()))
    return save(await whileSlow(get))
  }
  // One by one, so that not all of them are in memory together.
  for (const file of files) {
    const got = await whileSlow(() => getFiles([file]))
    if (!got) return false
    await saveFiles(got)
  }
  return true
}

/** A large video takes minutes on a slow connection, and nothing else shows that it is on its way. */
const SAY_SO_MS = 1500

async function whileSlow<T>(work: () => Promise<T>): Promise<T> {
  let said: Toast | null = null
  const slow = setTimeout(() => {
    useStore.getState().showToast('Getting the files…', { stays: true })
    said = useStore.getState().toast
  }, SAY_SO_MS)
  try {
    return await work()
  } finally {
    clearTimeout(slow)
    const { toast, dismissToast } = useStore.getState()
    if (said && toast === said) dismissToast()
  }
}

/** The files themselves: a browser does not send a download through the service worker. */
async function getFiles(list: { url: string; name: string }[]): Promise<File[] | null> {
  try {
    const files: File[] = []
    for (const { url, name } of list) {
      const res = await fetch(url)
      if (!res.ok) throw new Error(res.statusText)
      files.push(fileOf(await res.blob(), name))
    }
    return files
  } catch {
    useStore.getState().showToast('Could not save the file', { tone: 'error' })
    return null
  }
}

/** Hands media to another app, with the share menu of the phone. */
export async function shareAttachments(list: Pick<Attachment, 'url' | 'name'>[]): Promise<void> {
  const files = await whileSlow(() =>
    getFiles(list.map((a) => ({ url: srcOf(a), name: a.name || 'file' }))),
  )
  if (files) await shareFiles(files)
}

/** A picture that can go on the clipboard. */
export const isPicture = (a: Pick<Attachment, 'kind' | 'mime'>): boolean =>
  a.kind === 'image' || (a.kind === 'sticker' && a.mime.startsWith('image/'))

/** The clipboard only takes PNG, so any other kind of picture is drawn again. */
async function pngOf(url: string): Promise<Blob> {
  // The picture may be cached from an <img>, without the header that lets a script read it.
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const blob = await response.blob()
  if (blob.type === 'image/png') return blob
  const bitmap = await createImageBitmap(blob)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
  bitmap.close()
  return canvas.convertToBlob({ type: 'image/png' })
}

/** Puts a picture on the clipboard in full size, to paste in another chat or app. */
export async function copyPicture(a: Pick<Attachment, 'url'>): Promise<void> {
  const { showToast } = useStore.getState()
  try {
    // Given as a promise, so the copy still counts as part of the click when the picture is large.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngOf(srcOf(a)) })])
    showToast('Copied', { tone: 'done' })
  } catch {
    showToast('Could not copy', { tone: 'error' })
  }
}

/** The address of a file; with a width (in CSS pixels) the core sends a thumbnail. */
export const srcOf = (a: Pick<Attachment, 'url'>, width?: number): string =>
  a.url.startsWith('blob:') ? a.url : getClient().mediaUrl(a.url, width)
