import type { Clipboard, ClipboardItem } from 'electron'

/** How long a secret stays on the clipboard. The app says so when it copies one. */
export const SECRET_COPY_MS = 60_000

const raw = (format: string): string => `electron application/osclipboard;format="${format}"`

/** What asks the clipboard history of the system, and of programs that keep one, to skip this. */
const HINTS: Partial<Record<NodeJS.Platform, Record<string, string>>> = {
  linux: { [raw('x-kde-passwordManagerHint')]: 'secret' },
  darwin: { [raw('org.nspasteboard.ConcealedType')]: '1' },
  win32: { [raw('ExcludeClipboardContentFromMonitorProcessing')]: '1' },
}

interface Deps {
  clipboard: Pick<Clipboard, 'readText' | 'write' | 'writeText' | 'clear'>
  item: (data: Record<string, string>) => ClipboardItem
  platform: NodeJS.Platform
}

// Windows gives line ends back as \r\n.
const plain = (text: string): string => text.replace(/\r\n/g, '\n')

/** Copies a secret, and takes it off the clipboard again unless something else was copied since. */
export function createSecretCopy({ clipboard, item, platform }: Deps): {
  copy: (text: string) => Promise<void>
  clear: () => Promise<void>
} {
  let last: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = async (): Promise<void> => {
    clearTimeout(timer)
    const mine = last
    last = null
    if (mine !== null && plain(await clipboard.readText()) === plain(mine)) clipboard.clear()
  }
  const copy = async (text: string): Promise<void> => {
    clearTimeout(timer)
    last = text
    timer = setTimeout(() => void clear().catch(() => undefined), SECRET_COPY_MS)
    try {
      await clipboard.write([item({ 'text/plain': text, ...HINTS[platform] })])
    } catch {
      await clipboard.writeText(text) // this system does not take the hint
    }
  }
  return { copy, clear }
}
