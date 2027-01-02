import { Problem } from '@/components/Problem'
import { Spinner } from '@/components/Spinner'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { FlowMap, type FlowScreen } from '@/features/sync/FlowMap'
import { besideHere, setBeside, useBoth } from '@/features/sync/both'
import {
  FILLS_IN,
  keptText,
  webMailState,
  type FlowItem,
  type FlowPlace,
  type FlowStream,
  type WebMailState,
} from '@/features/sync/flow'
import { usePhone } from '@/hooks/useNarrow'
import { accountLabel } from '@/lib/accounts'
import { useHome } from '@/lib/home'
import { movedTo } from '@/lib/moved'
import { placeInText, placeTitle } from '@/lib/places'
import { startAgain } from '@/lib/page'
import { keepPlace } from '@/lib/webUpdate'
import { useStore } from '@/store'
import { hiddenHere, NO_DESK } from './desk'
import { theHome, type Surveyed } from './home'
import { isPhoneApp } from './phone'
import { switchComputer } from './session'

const LOOK_AGAIN = 30_000

const same = (a: Surveyed['accounts'][number]): string => `${a.network}:${a.handle || a.id}`

export interface WebView {
  places: FlowPlace[]
  screen: FlowScreen
  /** None of the computers could be asked. */
  failed: boolean
}

/** What the list and the map of a browser show. Its places are empty until they are known. */
export function useWebView(): WebView {
  const [found, setFound] = useState<Surveyed[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [leftOut, setLeftOut] = useState(() => hiddenHere() ?? [])
  const desk = useHome((s) => s.desk)
  const mailAt = useHome((s) => s.mail)
  const cloudCalendars = useHome((s) => s.cloudCalendars)
  const both = useBoth()
  const phone = usePhone()
  const [chosen] = useState(besideHere) // the page loads again after a change

  const look = useCallback(async () => {
    try {
      const list = await theHome()?.survey()
      if (!list) return
      setLeftOut(hiddenHere() ?? [])
      setFound((now) => (JSON.stringify(now) === JSON.stringify(list) ? now : list))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])
  // Again when the computer comes on, goes off or gives its mail.
  useEffect(() => {
    void look()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void look()
    }, LOOK_AGAIN)
    return () => clearInterval(t)
  }, [look, desk?.id, desk?.state, mailAt])

  const main = found?.find((p) => p.main)
  const places = useMemo((): FlowPlace[] => {
    if (!found || !main) return []
    const take = async (id: string | null): Promise<void> => {
      await theHome()?.takeMailFrom(id)
    }
    const ask = async (id: string): Promise<void> => {
      await theHome()?.askMail(id)
      await look()
    }
    const known = new Set(main.accounts.map(same))

    const leaveOut = async (id: string, out: boolean, at: string): Promise<void> => {
      const done = theHome()?.leaveOut(id, out, at)
      setLeftOut(hiddenHere() ?? [])
      try {
        await done
      } finally {
        setLeftOut(hiddenHere() ?? [])
      }
    }

    const showChats = async (c: { id: string; name: string }, on: boolean): Promise<void> => {
      setBeside(c, on)
      keepPlace()
      // The one with the mail can also have come along with that.
      if (!on && desk?.id === c.id && both.on) return both.set(false)
      useStore.getState().flushHeld() // a message that waits for Undo belongs to the chats of now
      startAgain()
    }

    const place = (p: Surveyed): FlowPlace => {
      const choices = (items: FlowItem[]): FlowItem[] =>
        p.canHide
          ? items.map((item) => ({
              ...item,
              pick: {
                on: !leftOut.includes(item.id),
                set: (on) => leaveOut(item.id, !on, p.id),
              },
            }))
          : items
      const beside = !p.main && main.alwaysOn
      const inUse = p.main || desk?.id === p.id
      const there = p.accounts.filter((a) => !movedTo(a))
      const withMain =
        p.main || chosen.some((c) => c.id === p.id) || (main.alwaysOn && inUse && both.on)
      const only = there.filter((a) => p.main || !known.has(same(a)))
      const chats = (only.length > 0 ? only : there).map((a) => ({
        id: a.id,
        name: accountLabel(a),
        network: a.network,
        handle: a.handle,
        account: a,
      }))
      const calendars = p.calendars.map((c) => ({ id: c.id, name: c.name }))
      const showsCalendars = main.alwaysOn ? cloudCalendars === p.alwaysOn && inUse : p.main
      // For what is on the main one itself there is nothing to be together with.
      const cloud = beside
        ? { id: main.id, hasMail: main.boxes.length > 0 }
        : { id: '', hasMail: false }
      const state = webMailState(p, cloud, desk)
      const streams: FlowStream[] = [
        {
          kind: 'chats',
          state: chats.length === 0 ? 'none' : withMain ? 'on' : 'off',
          items: inUse || withMain ? choices(chats) : chats,
          kept: !!p.kept?.chats && (inUse || withMain),
          why:
            (inUse || withMain ? keptText(p.kept?.chats, true) : undefined) ??
            (!p.main && withMain && chats.length > 0 ? FILLS_IN : undefined),
          ...(!p.main && chats.length > 0 && { onChange: (on: boolean) => showChats(p, on) }),
        },
        {
          kind: 'mail',
          items: choices(p.boxes.map((box) => ({ id: box.id, name: box.name, box }))),
          why: keptText(p.kept?.mail, true),
          kept: !!p.kept?.mail,
          ...mailOf(p.main && state === 'other' ? 'with' : state, p, {
            // Without mail in the Cloud there is nothing else to show.
            canHide: beside && cloud.hasMail,
            beside,
            shown: desk?.state === 'with' ? desk.name : undefined,
            take,
            ask,
          }),
        },
        {
          kind: 'calendars',
          state: calendars.length === 0 ? 'none' : showsCalendars ? 'on' : 'off',
          items: showsCalendars ? choices(calendars) : calendars,
          ...(showsCalendars && {
            why: keptText(p.kept?.calendars, true),
            kept: !!p.kept?.calendars,
          }),
          ...(beside &&
            cloudCalendars &&
            calendars.length > 0 && { why: 'The calendars of the Cloud show instead.' }),
        },
      ]
      if (!p.main && !main.alwaysOn)
        streams[0] = {
          ...streams[0]!,
          act: {
            label: 'Show only this one',
            run: () => {
              useStore.getState().flushHeld()
              setBeside(p, false)
              for (const c of chosen) setBeside(c, false)
              switchComputer(p.id)
              keepPlace()
              startAgain()
            },
          },
        }
      return {
        id: p.id,
        name: placeTitle(p.name),
        cloud: p.alwaysOn,
        note: p.alwaysOn ? 'Works while your computers are off' : 'On now',
        streams: !p.main && !main.alwaysOn ? streams.slice(0, 1) : streams,
      }
    }

    const list = found.map(place)
    for (const c of chosen) {
      if (found.some((p) => p.id === c.id)) continue
      const mail = desk?.id === c.id
      list.push({
        id: c.id,
        name: c.name,
        cloud: false,
        away: true,
        note: 'It cannot be reached right now.',
        streams: [
          {
            kind: 'chats',
            state: 'on',
            waits: true,
            items: [],
            why: 'Its chats show here by themselves once it is on, with Atrium running.',
            onChange: (on) => showChats(c, on),
          },
          ...(mail
            ? [
                {
                  kind: 'mail' as const,
                  state: 'off' as const,
                  items: [],
                  why: awayText(desk.boxes),
                },
              ]
            : []),
        ],
      })
    }
    if (desk?.name && !list.some((p) => p.id === desk.id))
      list.push({
        id: desk.id,
        name: desk.name,
        cloud: false,
        away: true,
        note: 'It cannot be reached right now.',
        streams: [{ kind: 'mail', state: 'off', items: [], why: awayText(desk.boxes) }],
      })
    return list
  }, [found, main, desk, both, cloudCalendars, look, leftOut, chosen])

  const screen = useMemo((): FlowScreen => {
    const name = desk?.name
    const more = [main, ...chosen.filter((c) => c.id !== main?.id)].map((c) =>
      placeInText(c?.name ?? ''),
    )
    const together =
      more.length > 1
        ? `You see ${more.slice(0, -1).join(', ')} and ${more.at(-1)} together.`
        : null
    return {
      kind: phone ? 'phone' : 'computer',
      title: phone ? 'This phone' : isPhoneApp() ? 'This device' : 'This browser',
      text: !main?.alwaysOn
        ? (together ??
          'Everything here comes from your computer. It has to be on, with Atrium running.')
        : name && desk.state === 'with'
          ? `The mail of the Cloud and of ${name} is together here, while ${name} is on.`
          : name && desk.state === 'away'
            ? `You see the Cloud. ${name} comes along by itself once it is on.`
            : (together ?? 'You see what is in the Cloud.'),
    }
  }, [phone, main, desk, chosen])

  return { places, screen, failed: failed && !found }
}

/** The map in a browser: the Cloud and the computers that are on, and what of them shows here. */
export function WebMap({ view }: { view: WebView }) {
  if (view.failed)
    return <Problem text="Your computers could not be asked. Atrium tries again by itself." />
  if (view.places.length === 0)
    return (
      <div className="flow-wait">
        <Spinner label="Looking at your computers" />
      </div>
    )
  return (
    <FlowMap
      places={view.places}
      screen={view.screen}
      hint="Press a name to leave it out here, or to bring it back. What is added later shows by itself."
    />
  )
}

/** What is missing while a computer is off. */
export function awayText(boxes: number | undefined): string {
  if (!boxes) return 'Its mail shows here by itself once it is on, with Atrium running.'
  return boxes === 1
    ? '1 mailbox is only there. It shows here by itself once that computer is on, with Atrium running.'
    : `${boxes} mailboxes are only there. They show here by themselves once that computer is on, with Atrium running.`
}

/** The switch or the button for the mail of a computer, and why it is like that. */
export function mailOf(
  state: WebMailState,
  { id }: Pick<Surveyed, 'id'>,
  o: {
    canHide: boolean
    beside: boolean
    /** The computer whose mail shows now. */
    shown?: string
    take: (id: string | null) => Promise<void>
    ask: (id: string) => Promise<void>
  },
): Pick<FlowStream, 'state' | 'why' | 'act' | 'onChange'> {
  const again = { label: 'Ask on that computer', run: () => o.ask(id) }
  switch (state) {
    case 'with':
      return {
        state: 'on',
        ...(o.canHide && { onChange: (on: boolean) => o.take(on ? id : NO_DESK) }),
      }
    case 'hidden':
      return { state: 'off', onChange: (on) => o.take(on ? id : NO_DESK) }
    case 'other':
      // A switch only where it can go off again.
      if (o.canHide)
        return {
          state: 'off',
          why: o.shown
            ? `You see the mail of ${o.shown} now. One computer at a time can stand beside the Cloud.`
            : 'The mail of one computer at a time can stand beside that of the Cloud.',
          onChange: (on) => o.take(on ? id : NO_DESK),
          act: { label: 'Show this one', run: () => o.take(id) },
        }
      return {
        state: 'off',
        why: 'The mail of one computer at a time can stand beside that of the Cloud.',
        act: { label: 'Show this one', run: () => o.take(id) },
      }
    case 'apart':
      return {
        state: 'ask',
        why: 'That computer does not show the Cloud yet, so the two cannot be together. Turn the mailbox on under “Phone and browsers” there: Settings, Accounts.',
      }
    case 'ask':
      return {
        state: 'ask',
        why: 'That computer has to allow it first.',
        act: again,
      }
    case 'waiting':
      return {
        state: 'ask',
        why: 'Atrium on that computer now asks whether mail may be here. After your yes it shows by itself.',
      }
    case 'denied':
      return {
        state: 'ask',
        why: 'That computer said no. You can ask again in 10 minutes, or turn it on there: Settings, Devices and Cloud.',
      }
    case 'switch':
      return {
        state: 'ask',
        why: 'Turn it on in Atrium on that computer: Settings, Devices and Cloud.',
      }
    case 'old':
      return { state: 'ask', why: 'Update Atrium on that computer to see its mail here.' }
    case 'away':
      return { state: 'off', why: 'It does not answer right now.' }
    default:
      return { state: 'none' }
  }
}
