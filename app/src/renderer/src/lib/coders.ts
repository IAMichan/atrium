import { create } from 'zustand'
import { getClient } from '@/api/session'
import type { Coder, CoderAction, CoderChoices } from '@/api/types'

export const T3CODE = 't3code'

interface Coders {
  /** How the agent of a chat is doing, for the chats that were opened. */
  byChat: Record<string, Coder>
  /** What an agent can be set to, per account. */
  choices: Record<string, CoderChoices>
}

export const useCoders = create<Coders>(() => ({ byChat: {}, choices: {} }))

/** The newest question per chat: an answer that was overtaken must not come back. */
const asked = new Map<string, number>()

const keep = (chatId: string, coder: Coder): void =>
  useCoders.setState((s) => ({ byChat: { ...s.byChat, [chatId]: coder } }))

async function newest(chatId: string, ask: () => Promise<Coder>): Promise<void> {
  const turn = (asked.get(chatId) ?? 0) + 1
  asked.set(chatId, turn)
  const coder = await ask()
  if (asked.get(chatId) === turn) keep(chatId, coder)
}

export const loadCoder = (chatId: string): Promise<void> =>
  newest(chatId, () => getClient().coder(chatId))

/** The core says that something changed. Only a chat that was looked at asks what. */
export function coderChanged(chatId: string): void {
  if (useCoders.getState().byChat[chatId]) void loadCoder(chatId).catch(() => undefined)
}

export const act = (chatId: string, action: CoderAction): Promise<void> =>
  newest(chatId, () => getClient().actCoder(chatId, action))

export async function loadChoices(accountId: string): Promise<CoderChoices> {
  const choices = await getClient().coderChoices(accountId)
  useCoders.setState((s) => ({ choices: { ...s.choices, [accountId]: choices } }))
  return choices
}
