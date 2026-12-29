import { useEffect, useMemo, useState } from 'react'
import { getClient } from '@/api/session'
import type { Person } from '@/api/types'
import { MOST_OTHERS, useCalls } from '@/calls'
import { useStore } from '@/store'
import { Buttons, clip, closeDialog, errorMessage, Modal, useAction } from './kit'
import { PersonPicker, usePeople, type PeopleState } from './Pickers'

/** The people of a group, without the user. */
function useMembers(chatId: string | undefined): PeopleState & { reload: () => void } {
  const [state, setState] = useState<PeopleState>({ status: 'loading', people: [], error: null })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!chatId) return
    let live = true
    setState({ status: 'loading', people: [], error: null })
    getClient()
      .members(chatId)
      .then(
        (list) =>
          live && setState({ status: 'ready', people: list.filter((p) => !p.is_me), error: null }),
        (e: unknown) =>
          live &&
          setState({
            status: 'error',
            people: [],
            error: errorMessage(e, 'Could not load the list of people.'),
          }),
      )
    return () => {
      live = false
    }
  }, [chatId, attempt])
  return { ...state, reload: () => setAttempt((n) => n + 1) }
}

function useChosen(): [Person[], Set<string>, (p: Person) => void, (list: Person[]) => void] {
  const [chosen, setChosen] = useState<Person[]>([])
  const ids = useMemo(() => new Set(chosen.map((p) => p.id)), [chosen])
  const toggle = (p: Person): void =>
    setChosen((list) =>
      list.some((x) => x.id === p.id) ? list.filter((x) => x.id !== p.id) : [...list, p],
    )
  return [chosen, ids, toggle, setChosen]
}

const tooMany = (): string => `No more than ${MOST_OTHERS + 1} people fit in a call`

/** Whose phones ring when a group is called. Everybody, unless that are too many. */
export function CallGroupDialog({ chatId, video }: { chatId: string; video: boolean }) {
  const chat = useStore((s) => s.chats[chatId])
  const members = useMembers(chatId)
  const [chosen, ids, toggle, setChosen] = useChosen()
  const { people } = members
  useEffect(() => {
    if (people.length <= MOST_OTHERS) setChosen(people)
  }, [people, setChosen])
  if (!chat) return null

  const call = (): void => {
    if (chosen.length === 0 || chosen.length > MOST_OTHERS) return
    closeDialog()
    void useCalls.getState().start(
      chatId,
      video,
      chosen.map((p) => p.id),
    )
  }
  return (
    <Modal
      label={`Call people in ${chat.title}`}
      title={video ? 'Video call' : 'Call'}
      sub={`Choose whose phones ring in ${clip(chat.title, 40)}`}
      width={460}
      fill
      onClose={closeDialog}
      onSubmit={call}
      error={chosen.length > MOST_OTHERS ? tooMany() : null}
      foot={
        <Buttons
          onClose={closeDialog}
          label={chosen.length > 1 ? `Call ${chosen.length} people` : 'Call'}
          disabled={chosen.length === 0 || chosen.length > MOST_OTHERS}
        />
      }
    >
      <PersonPicker
        accountId={null}
        people={members}
        mode="multi"
        selected={ids}
        placeholder="Search by name, number or username…"
        onPick={toggle}
      />
    </Modal>
  )
}

/** Asks more people to join the call that goes on here. */
export function AddToCallDialog() {
  const call = useCalls((s) => (s.mine ? s.calls[s.mine.id] : undefined))
  const inGroup = useStore((s) => !!call?.chat_id && s.chats[call.chat_id]?.kind === 'group')
  const members = useMembers(inGroup ? call?.chat_id : undefined)
  const known = usePeople(call && !call.add_members_only ? call.account_id : null)
  const [chosen, ids, toggle] = useChosen()
  const { busy, error, run } = useAction()

  const there = useMemo(() => new Set((call?.people ?? []).map((p) => p.id)), [call?.people])
  // Who is in the group comes first, then everybody else.
  const people = useMemo(() => {
    if (!inGroup) return known
    if (call?.add_members_only) return members
    const first = new Set(members.people.map((p) => p.id))
    return {
      status: members.status === 'loading' ? ('loading' as const) : known.status,
      error: known.error,
      people: [...members.people, ...known.people.filter((p) => !first.has(p.id))],
      reload: known.reload,
    }
  }, [inGroup, call?.add_members_only, members, known])
  const exclude = useMemo(() => {
    const out = new Set(there)
    // In a call with one person that is who it is with.
    if (!inGroup) for (const p of known.people) if (p.chat_id === call?.chat_id) out.add(p.id)
    return out
  }, [there, inGroup, known.people, call?.chat_id])

  // The call ended while this was open.
  const gone = !call
  useEffect(() => {
    if (gone) closeDialog()
  }, [gone])
  if (!call) return null

  const most = call.network === 'whatsapp' ? MOST_OTHERS - Math.max(1, there.size) : Infinity
  const full = chosen.length > most
  const add = (): void => {
    if (chosen.length === 0 || full) return
    void run(async () => {
      await useCalls.getState().add(chosen.map((p) => p.id))
      closeDialog()
      if (call.network === 'telegram')
        useStore.getState().showToast('They get a message that they can join', { tone: 'done' })
    })
  }
  return (
    <Modal
      label="Add people to the call"
      title="Add people to the call"
      sub={
        call.add_members_only
          ? 'People of this group can join. They get a message, their phone does not ring.'
          : undefined
      }
      width={460}
      fill
      onClose={closeDialog}
      onSubmit={add}
      busy={busy}
      error={full ? tooMany() : error}
      foot={
        <Buttons
          onClose={closeDialog}
          label={chosen.length > 1 ? `Add ${chosen.length} people` : 'Add'}
          busy={busy}
          busyLabel="Adding…"
          disabled={chosen.length === 0 || full}
        />
      }
    >
      <PersonPicker
        accountId={call.add_members_only ? null : call.account_id}
        people={people}
        mode="multi"
        selected={ids}
        exclude={exclude}
        disabled={busy}
        placeholder="Search by name, number or username…"
        onPick={toggle}
      />
    </Modal>
  )
}
