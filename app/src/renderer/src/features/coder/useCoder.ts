import { useEffect } from 'react'
import type { Chat, Coder } from '@/api/types'
import { loadCoder, T3CODE, useCoders } from '@/lib/coders'
import { useStore } from '@/store'

const FIRST_RETRY_MS = 2000
const LAST_RETRY_MS = 60_000

/** The agent of a chat, or undefined for an ordinary chat and until it is known. */
export function useCoder(chat: Chat | undefined): Coder | undefined {
  const id = chat?.network === T3CODE ? chat.id : undefined
  // After a lost connection what happened meanwhile did not come in.
  const live = useStore((s) => s.streamOpen)
  const state = useStore((s) => s.accounts[chat?.account_id ?? '']?.state)
  useEffect(() => {
    if (!id) return
    let timer = 0
    let wait = FIRST_RETRY_MS
    let open = true
    // Just after the start the account is still connecting. What was known stays meanwhile; the bar
    // above the messages says when it is not connected.
    const again = (): void => {
      loadCoder(id).catch(() => {
        if (!open) return
        timer = window.setTimeout(again, wait)
        wait = Math.min(wait * 2, LAST_RETRY_MS)
      })
    }
    again()
    return () => {
      open = false
      window.clearTimeout(timer)
    }
  }, [id, live, state])
  return useCoders((s) => (id ? s.byChat[id] : undefined))
}
