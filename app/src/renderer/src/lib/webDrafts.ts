import { create } from 'zustand'

/** A draft of a web mailbox that waits to be sent, is going out, or did not. */
export interface WebDraft {
  state: 'held' | 'sending' | 'failed'
  /** Why it did not go out. */
  problem?: string
}

/** By the id of the mail. What is not in here is a draft like any other. */
export const useWebDrafts = create<Record<string, WebDraft>>(() => ({}))

export function setWebDraft(id: string, draft: WebDraft | null): void {
  useWebDrafts.setState((all) => {
    const { [id]: _, ...rest } = all
    return draft ? { ...rest, [id]: draft } : rest
  }, true)
}

export const webDraftBusy = (): boolean =>
  Object.values(useWebDrafts.getState()).some((d) => d.state !== 'failed')
