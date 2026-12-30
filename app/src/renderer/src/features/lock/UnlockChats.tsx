import { LockKeyhole, ScanFace } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { checkPasscode, unlockWithBiometrics, useLock, WaitError } from '@/lib/appLock'
import { biometricsName } from '@/lib/biometrics'
import { hapticError } from '@/lib/haptics'
import { isTouch } from '@/lib/screen'
import { useStore } from '@/store'
import { openLockedChats } from '@/store/lockedChats'
import { closeDialog, Modal } from '../dialogs/kit'
import { PasscodeFlow } from './PasscodeFlow'
import { SecretField } from './SecretField'
import { useWait } from './useWait'

/** Asks for the passcode before locked chats show. A device without one sets it first. */
export function UnlockChatsDialog() {
  const on = useLock((s) => s.on)
  const [had] = useState(on)
  if (had) return <Unlock />
  return (
    <PasscodeFlow
      task="set"
      onClose={() => {
        closeDialog()
        if (useLock.getState().on) openLockedChats()
      }}
    />
  )
}

/** Sets a passcode on this device, for something that needs one. */
export function PasscodeDialog({ done }: { done: () => void }) {
  return (
    <PasscodeFlow
      task="set"
      onClose={() => {
        closeDialog()
        if (useLock.getState().on) done()
      }}
    />
  )
}

function Unlock() {
  const { digits, until, bio } = useLock()
  const [wait, firstWait] = useWait(until)
  const [text, setText] = useState('')
  const [forgot, setForgot] = useState(false)
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const looking = useRef(false)
  const boxes = digits > 0 && !forgot
  const waiting = wait > 0

  useEffect(() => field.current?.focus(), [waiting, busy, forgot])

  const open = (): void => {
    closeDialog()
    openLockedChats()
  }
  const look = useCallback(async (): Promise<void> => {
    if (looking.current) return
    looking.current = true
    if (await unlockWithBiometrics()) open()
    looking.current = false
  }, [])
  // The person just asked for these chats, so their face or finger can answer at once.
  useEffect(() => {
    if (bio) void look()
  }, [bio, look])

  const submit = async (typed: string): Promise<void> => {
    if (busy || waiting || !typed) return
    setBusy(true)
    setWrong(false)
    let right = false
    try {
      right = await checkPasscode(typed)
      if (right) return open()
      hapticError()
      setWrong(true)
    } catch (error) {
      if (!(error instanceof WaitError)) setWrong(true)
    } finally {
      if (!right) {
        setText('')
        setBusy(false)
      }
    }
  }

  const problem = waiting
    ? `Too many wrong tries. Try again in ${wait} s.`
    : wrong
      ? forgot
        ? 'That is not the recovery code.'
        : 'That is not the passcode.'
      : null

  return (
    <Modal
      label="Locked chats"
      title="Locked chats"
      sub={
        forgot
          ? 'Type the recovery code you got when you set the passcode.'
          : 'Type the passcode of Atrium to see them.'
      }
      width={400}
      onClose={closeDialog}
      onSubmit={() => void submit(text)}
      busy={busy}
      foot={
        <>
          <span className="dlg-extra">
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setForgot(!forgot)
                setText('')
                setWrong(false)
              }}
            >
              {forgot ? 'Use the passcode' : 'Forgot your passcode?'}
            </button>
          </span>
          {bio && !forgot && !(boxes && isTouch()) && (
            <button type="button" className="btn" onClick={() => void look()}>
              <ScanFace size={16} aria-hidden="true" /> {biometricsName()}
            </button>
          )}
          <button type="submit" className="btn primary" disabled={busy || waiting || !text}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
        </>
      }
    >
      <SecretField
        ref={field}
        digits={boxes ? digits : 0}
        value={text}
        label={forgot ? 'Recovery code' : 'Passcode'}
        readable={forgot}
        wrong={wrong}
        busy={busy}
        disabled={waiting}
        onChange={(next) => {
          setText(next)
          setWrong(false)
        }}
        onFull={(full) => void submit(full)}
        onBiometrics={bio && !forgot ? () => void look() : undefined}
      >
        {problem && (
          <p className="dlg-error inline" aria-hidden={waiting}>
            {problem}
          </p>
        )}
        <span className="sr-only" role="alert">
          {/* Once: a screen reader would otherwise say every second that goes by. */}
          {waiting ? `Too many wrong tries. Try again in ${firstWait} s.` : problem}
        </span>
      </SecretField>
    </Modal>
  )
}

/** In the place of locked chats, or of one that is open: only that it is there. */
export function LockedAway({ one }: { one?: boolean }) {
  const solo = useStore((s) => s.soloKey !== null)
  return (
    <div className="empty">
      <LockKeyhole size={32} aria-hidden="true" />
      <h2>{one ? 'This chat is locked' : 'Your locked chats'}</h2>
      <p>Atrium asks for your passcode before it shows them.</p>
      <button
        className="btn primary"
        onClick={() => useStore.getState().openDialog({ type: 'unlock-chats' })}
      >
        Unlock
      </button>
      {one && !solo && (
        <button className="btn" onClick={() => useStore.getState().closeConversation()}>
          Back to all chats
        </button>
      )}
    </div>
  )
}
