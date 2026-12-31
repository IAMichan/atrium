import { Problem } from '@/components/Problem'
import { useEffect, useState } from 'react'
import { getClient } from '@/api/session'
import type { Keeping, TypedSettings } from '@/api/types'
import { readProblem } from '@/lib/readProblem'
import { useStore } from '@/store'
import { useOtherComputer } from '../sync/elsewhere'
import { Group, Switch } from './kit'

interface Kept<T> {
  read: () => Promise<T>
  write: (value: T) => Promise<T>
}

/** A setting that the core keeps, because it also counts while no window is open. */
function useKept<T>(kept: Kept<T>) {
  const [value, setValue] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    kept
      .read()
      .then((v) => live && setValue(v))
      .catch((e: unknown) => live && setError(readProblem(e)))
    return () => {
      live = false
    }
  }, [kept])

  const change = (next: T): void => {
    setValue(next)
    setError(null)
    kept.write(next).catch(() => {
      setValue(value)
      setError('Could not change this setting. Try again.')
    })
  }
  // Only the computer with the chats can change it; from here it is just shown.
  const elsewhere = useOtherComputer()
  const note = error ? (
    <div className="srow">
      <Problem text={error} />
    </div>
  ) : (
    elsewhere && (
      <div className="srow">
        <span className="fine">You change this in Atrium on the computer with your chats.</span>
      </div>
    )
  )
  return { value, change, note, fixed: !value || elsewhere }
}

const KEEPING: Kept<Keeping> = {
  read: () => getClient().keeping(),
  write: (value) => getClient().setKeeping(value),
}
const TYPED: Kept<TypedSettings> = {
  read: () => getClient().typedSettings(),
  write: (value) => getClient().setTypedSettings(value),
}

function KeepVanishing() {
  const { value, change, note, fixed } = useKept(KEEPING)
  return (
    <>
      <Switch
        id="keep-vanishing"
        title="Keep view-once and disappearing messages"
        hint="You can still open them after they are gone from the chat. Atrium encrypts them. The sender does not expect this. View-once photos and videos only work on Signal, Telegram and Instagram: on other networks Atrium does not get them."
        checked={value?.vanishing ?? false}
        disabled={fixed}
        onChange={(vanishing) => change({ vanishing })}
      />
      {note}
    </>
  )
}

function TypedNothing() {
  const { value, change, note, fixed } = useKept(TYPED)
  const hidden = useStore((s) => s.prefs.hideReceipts || s.prefs.hideTyping)
  return (
    <>
      <Switch
        id="typed"
        title="Show who typed, but sent nothing"
        brief
        hint="A small line in the chat when somebody starts to write and gives up. No network tells what they wrote. Not in channels and chats under Low priority. Turning it off removes the lines."
        checked={value?.on ?? false}
        disabled={fixed}
        onChange={(on) => value && change({ ...value, on })}
      />
      <Switch
        id="typed-online"
        title="Also when no chat is open"
        hint="WhatsApp and encrypted chats on Messenger only tell it while you are online. With this on you are, for as long as you use this computer. Others see that, also in chats you read privately, and your phone stays quiet meanwhile. X only tells it about the chat that is open."
        checked={!!value?.on && value.stay_online}
        disabled={fixed || !value?.on}
        onChange={(stay_online) => value && change({ ...value, stay_online })}
      />
      {value?.on && !value.stay_online && hidden && (
        <div className="srow">
          <span className="fine">
            While you read privately, WhatsApp, Messenger and X do not tell who is typing, so no
            lines come from them. For WhatsApp and encrypted chats on Messenger, turn on “Also when
            no chat is open”.
          </span>
        </div>
      )}
      {note}
    </>
  )
}

/** What stays of messages that others delete, let disappear or never send. */
export function VanishedSettings() {
  const hideDeleted = useStore((s) => s.prefs.hideDeleted)
  return (
    <Group title="Deleted, disappearing and unsent">
      <Switch
        id="hide-deleted"
        title="Hide deleted messages"
        hint="Messages that someone deletes disappear from your view instead of leaving a note."
        checked={hideDeleted}
        onChange={(v) => useStore.getState().setPref('hideDeleted', v)}
      />
      <KeepVanishing />
      <TypedNothing />
    </Group>
  )
}
