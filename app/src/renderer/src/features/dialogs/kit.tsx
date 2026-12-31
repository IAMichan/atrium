import { errorMessage } from '@/lib/errorMessage'
import { useAction } from '@/hooks/useAction'
import { Spinner } from '@/components/Spinner'
import { Tick } from '@/components/Tick'
import { CircleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useAllConversations } from '@/hooks/useConversations'
import type { Conversation } from '@/lib/merge'
import { Dialog } from '@/components/Dialog'
import { HideKeysIcon } from '@/components/HideKeysIcon'
import { useStore } from '@/store'

export { errorMessage, useAction }

interface ModalProps {
  label: string
  title: string
  sub?: ReactNode
  /** In the place of the title and the line below it. It has to hold the heading itself. */
  head?: ReactNode
  width?: number
  onClose: () => void
  /** Called on Enter and on the primary button. */
  onSubmit?: () => void
  busy?: boolean
  error?: string | null
  foot: ReactNode
  /** Lists and search fields fill the dialog edge to edge. */
  flush?: boolean
  /** The body does not scroll itself; a list inside it does (see .dlg-scroll). */
  fill?: boolean
  children: ReactNode
}

/** The frame of every dialog: heading, scrolling body, error line and buttons. */
export function Modal({
  label,
  title,
  sub,
  head,
  width = 460,
  onClose,
  onSubmit,
  busy,
  error,
  foot,
  flush,
  fill,
  children,
}: ModalProps) {
  const form = useRef<HTMLFormElement>(null)
  const wasBusy = useRef(false)
  useEffect(() => {
    // A disabled button drops focus; give it back so that Enter keeps working after an error.
    if (
      wasBusy.current &&
      !busy &&
      form.current &&
      !form.current.contains(document.activeElement)
    ) {
      form.current
        .querySelector<HTMLElement>('button[type="submit"]:not(:disabled), input, textarea')
        ?.focus()
    }
    wasBusy.current = !!busy
  }, [busy])
  return (
    <Dialog label={label} width={width} onClose={onClose}>
      <form
        ref={form}
        className="dlg"
        noValidate
        onKeyDown={(e) => {
          // Colour, icon and day buttons select with Space; Enter confirms the dialog.
          const target = e.target as HTMLElement
          if (
            e.key === 'Enter' &&
            !e.defaultPrevented &&
            target.matches('button') &&
            target.closest('.dlg-swatches, .dlg-icons, .dlg-days')
          ) {
            e.preventDefault()
            e.currentTarget.requestSubmit()
          }
        }}
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) onSubmit?.()
        }}
      >
        <header className="dlg-head">
          {head ?? (
            <>
              <h2>{title}</h2>
              {sub && <p>{sub}</p>}
            </>
          )}
        </header>
        <div className={`dlg-body scroll${flush || fill ? ' flush' : ''}${fill ? ' fill' : ''}`}>
          {children}
        </div>
        {error && <ErrorLine text={error} />}
        {foot && <footer className="dlg-foot">{foot}</footer>}
      </form>
    </Dialog>
  )
}

/** After a single choice, so that Enter confirms the dialog. */
export function focusSubmit(): void {
  window.setTimeout(
    () => document.querySelector<HTMLButtonElement>('.dialog form button[type="submit"]')?.focus(),
    0,
  )
}

export function ErrorLine({ text }: { text: string }) {
  return (
    <p className="dlg-error" role="alert">
      <CircleAlert size={15} aria-hidden="true" /> <span>{text}</span>
    </p>
  )
}

interface ButtonsProps {
  onClose: () => void
  label: string
  busyLabel?: string
  busy?: boolean
  disabled?: boolean
  cancel?: string
  /** Extra controls on the left. */
  extra?: ReactNode
}

/** Cancel on the left of the primary button; the primary one submits the form. */
export function Buttons({
  onClose,
  label,
  busyLabel,
  busy,
  disabled,
  cancel = 'Cancel',
  extra,
}: ButtonsProps) {
  return (
    <>
      {extra && <span className="dlg-extra">{extra}</span>}
      <HideKeyboard />
      <button type="button" className="btn" onClick={onClose}>
        {cancel}
      </button>
      <button type="submit" className="btn primary" disabled={disabled || busy}>
        {busy ? (busyLabel ?? `${label}…`) : label}
        <Tick />
      </button>
    </>
  )
}

/** Only there while an on-screen keyboard is (`data-keyboard`, lib/ownKeys.ts): it hides half the form. */
function HideKeyboard() {
  return (
    <button
      type="button"
      className="btn dlg-hide-keys"
      aria-label="Hide the keyboard"
      // The dialog takes the focus from the field, so that Escape and Tab keep working in it.
      onClick={(e) => e.currentTarget.closest<HTMLElement>('.dialog')?.focus()}
    >
      <HideKeysIcon />
    </button>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="dlg-empty">{children}</p>
}

export function Loading({ text = 'Loading…' }: { text?: string }) {
  return (
    <p className="dlg-empty" role="status">
      <Spinner /> {text}
    </p>
  )
}

export const closeDialog = (): void => useStore.getState().closeDialog()

/** First line of a message, for a quiet preview. */
export function clip(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** The conversation behind a key. Never select it straight from the store: it is a new object each time. */
export function useConversationByKey(key: string): Conversation | null {
  const all = useAllConversations()
  return useMemo(() => all.find((c) => c.key === key) ?? null, [all, key])
}
