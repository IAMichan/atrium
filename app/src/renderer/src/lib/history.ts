import type { HistoryAnswer, HistoryImport } from '@/api/types'
import { displayName } from '@/lib/files'

const whatsapp = (h: HistoryAnswer): HistoryImport => ({
  ...h,
  network: 'whatsapp',
  source: 'phone',
})

/** The import of each network that has one. */
export function histories(answer: HistoryAnswer): HistoryImport[] {
  return answer.networks ?? (answer.chats > 0 ? [whatsapp(answer)] : [])
}

/** The same with news about one network, which has no name when it comes from an older core. */
export function withHistory(
  list: HistoryImport[],
  news: HistoryImport | HistoryAnswer,
): HistoryImport[] {
  const one = 'network' in news ? news : whatsapp(news)
  if (one.chats === 0) return list.filter((h) => h.network !== one.network)
  return list.some((h) => h.network === one.network)
    ? list.map((h) => (h.network === one.network ? one : h))
    : [...list, one]
}

/** It goes on by itself, also when it has to wait for something. */
export const isImporting = (h: HistoryImport): boolean => h.state !== 'idle' && h.state !== 'done'

/** The chat an import is busy with. WhatsApp and Signal call someone without a name or number "Unknown". */
export const chatName = (title: string): string =>
  title === 'Unknown' ? 'Unnamed chat' : displayName(title)
