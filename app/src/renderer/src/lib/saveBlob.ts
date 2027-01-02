import { useStore } from '@/store'
import { isAppleTouch } from '@/web/installed'
import { isPhoneApp } from '@/web/phone'
import { downloadBlob } from './files'
import { isTouch } from './screen'
import { isWebVersion } from './web'

const ENDINGS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'application/pdf': 'pdf',
}

/** A file with an ending: a phone looks at that to see that it can go with the photos. */
export function fileOf(blob: Blob, name: string): File {
  const ending = ENDINGS[blob.type]
  const whole = ending && !/\.\w{2,5}$/.test(name) ? `${name}.${ending}` : name
  return new File([blob], whole, { type: blob.type })
}

/**
 * An iPhone or iPad saves with its share menu, where Save Image puts a photo with the others. A
 * download from the home screen opens a page there that is hard to leave. The app for them opens
 * that menu by itself for a download.
 */
export const savesByShare = (): boolean =>
  isWebVersion && isAppleTouch() && !isPhoneApp() && typeof navigator.share === 'function'

/** Files that are saved at once go together: into one share menu, and not one after the other. */
export const savesTogether = (): boolean => savesByShare() || isPhoneApp()

/** Whether there is a share menu for files besides saving them. */
export const canShareFiles = (): boolean =>
  isWebVersion &&
  isTouch() &&
  !savesByShare() &&
  !isPhoneApp() &&
  typeof navigator.canShare === 'function'

/** Opens the share menu. False when it cannot take these; giving up is an answer too. */
async function share(files: File[], again: string): Promise<'done' | 'stopped' | 'no'> {
  // Only the files: with a title or text beside them an iPhone no longer offers to save a photo.
  const what = { files }
  if (!navigator.canShare?.(what)) return 'no'
  try {
    await navigator.share(what)
    return 'done'
  } catch (error) {
    const { name } = error as DOMException
    if (name === 'AbortError' || name === 'InvalidStateError') return 'stopped'
    if (name !== 'NotAllowedError') return 'no'
    // Getting the files took so long that the tap no longer counts: this one is right away.
    useStore.getState().showToast('It is ready', {
      action: { label: again, run: () => void share(files, again) },
    })
    return 'stopped'
  }
}

/** Shorter than the app waits for the next one (ios/Atrium/Files.swift). */
const BETWEEN_MS = 200

/** Saves files that are here. False when the person gave up, or has to tap once more. */
export async function saveFiles(files: File[]): Promise<boolean> {
  if (savesByShare()) {
    const how = await share(files, 'Save')
    if (how !== 'no') return how === 'done'
  }
  for (const [i, file] of files.entries()) {
    // Of downloads that start at the same moment, the app for iPhone and iPad only gets the last.
    if (i > 0) await new Promise((done) => setTimeout(done, BETWEEN_MS))
    downloadBlob(file, file.name)
  }
  return true
}

export const saveBlob = (blob: Blob, name: string): Promise<boolean> =>
  saveFiles([fileOf(blob, name)])

/** Hands files to another app of the phone. */
export async function shareFiles(files: File[]): Promise<void> {
  if ((await share(files, 'Share')) === 'no')
    useStore.getState().showToast('This device cannot share this file', { tone: 'error' })
}
