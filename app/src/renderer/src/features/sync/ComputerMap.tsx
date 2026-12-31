import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { CalendarPlace } from '@/api/calendar'
import type { Mailbox, MailPlaces } from '@/api/mail'
import { getClient } from '@/api/session'
import type {
  Account,
  SyncCloud,
  SyncShown,
  SyncShownPlace,
  SyncSource,
  SyncStatus,
} from '@/api/types'
import { accountLabel } from '@/lib/accounts'
import { td } from '@/lib/i18n'
import { movedTo } from '@/lib/moved'
import { isCloudName, placeInText, placeTitle } from '@/lib/places'
import { useStore } from '@/store'
import { useCalendar } from '@/store/calendar'
import { canGoToCloud, canMoveFromMap } from '../mail/toCloud'
import { Segmented } from '../settings-parts/kit'
import { FlowMap, type FlowScreen } from './FlowMap'
import { alsoOn, FILLS_IN, keptText, type FlowItem, type FlowPlace, type FlowStream } from './flow'
import { useLeftOut, type LeftOut } from './leftOut'
import { RenameComputerDialog } from './AccountDialogs'
import { MoveDialog } from './Move'
import { refreshSyncStatus } from './syncState'

const LOOK_AGAIN = 10_000

interface Around {
  cloud: SyncCloud | null
  sources: SyncSource[]
  mail: MailPlaces | null
  calendar: CalendarPlace | null
}

/** What the app does not know by itself. Something that an older core cannot say stays empty. */
function useAround(): Around | null {
  const [around, setAround] = useState<Around | null>(null)
  useEffect(() => {
    let alive = true
    const none = (): null => null
    const look = async (): Promise<void> => {
      const c = getClient()
      const [cloud, sources, mail, calendar] = await Promise.all([
        c.syncCloud().catch(none),
        c.syncSources().catch(none),
        c.mail.places().catch(none),
        c.calendar.place().catch(none),
      ])
      const next = { cloud, sources: sources ?? [], mail, calendar }
      if (alive) setAround((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
    }
    void look()
    const t = setInterval(() => void look(), LOOK_AGAIN)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])
  return around
}

/**
 * What there is on each of them, also what does not show here. It comes by itself, because a computer
 * that just went off takes a while to not answer.
 */
function useShown(): [SyncShown | null, (change: (now: SyncShown) => SyncShown) => void] {
  const [shown, setShown] = useState<SyncShown | null>(null)
  useEffect(() => {
    let alive = true
    let t: ReturnType<typeof setTimeout> | undefined
    const look = async (): Promise<void> => {
      const next = await getClient()
        .syncShown()
        .catch(() => null)
      if (!alive) return
      if (next) setShown((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
      t = setTimeout(() => void look(), LOOK_AGAIN)
    }
    void look()
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [])
  const change = useCallback(
    (how: (now: SyncShown) => SyncShown) => setShown((now) => now && how(now)),
    [],
  )
  return [shown, change]
}

/** The key of this computer among the places, as in SyncShown. */
const HERE = ''
const APP = 'app'

const NONE = 'No chat accounts are connected here.'

const chatItems = (accounts: readonly Account[]): FlowItem[] =>
  accounts
    .filter((a) => !movedTo(a))
    .map((a) => ({
      id: a.id,
      name: accountLabel(a),
      network: a.network,
      handle: a.handle,
      account: a,
    }))

const boxItems = (boxes: readonly Mailbox[]): FlowItem[] =>
  boxes.map((b) => ({ id: b.id, name: b.name, box: b }))

const show = async (id: string, here: boolean): Promise<void> => {
  useStore.getState().flushHeld() // a message that waits for Undo belongs to the chats of now
  await getClient().syncSetSource(id, here)
}

/** The page loads again when the list is another one. */
const showBeside = async (ids: string[]): Promise<void> => {
  useStore.getState().flushHeld()
  await getClient().syncSetBeside(ids)
}

const open = async (options: { web_access?: boolean; web_mail?: boolean }): Promise<void> => {
  await getClient().syncOptions(options)
  await refreshSyncStatus()
}

const allowMail = (first?: () => Promise<void>): void =>
  useStore.getState().openDialog({
    type: 'confirm',
    title: 'Show the mail of this computer in your browsers?',
    text: 'You can then read and send it on your phone and in every browser that is signed in to this account, while this computer is on. Whoever gets into such a browser can read your mail as well, with the codes and links that reset passwords.',
    action: 'Show mail',
    run: async () => {
      await first?.()
      await open({ web_access: true, web_mail: true })
    },
  })

export interface ComputerView {
  /** What is where, and what of it shows on this computer or on phones and in browsers. */
  here: FlowPlace[]
  phone: FlowPlace[]
  /** The Cloud, when it is on. */
  cloudId: string | null
  /** The Cloud also keeps to what is chosen here for phones and browsers. */
  cloudKeeps: boolean
  /** The windows that can be open. */
  dialogs: ReactNode
}

/** What the list and the map of the app show. Null until it is known. */
export function useComputerView(status: SyncStatus): ComputerView | null {
  const around = useAround()
  const [moving, setMoving] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const accounts = useStore((s) => s.accounts)
  const boxes = useStore((s) => s.mail.boxes)
  const agenda = useCalendar((s) => s.overview)

  const [shown, change] = useShown()

  const follow = status.follow
  const host =
    around?.sources.find((s) => s.id === around.cloud?.device_id) ??
    around?.sources.find((s) => s.always_on)
  const cloudId = host?.id ?? around?.cloud?.device_id ?? null
  const combined = !!cloudId && follow?.id === cloudId
  const beside = useMemo(() => status.beside ?? [], [status.beside])

  // What the app here does not show is one list. What goes to no phone or browser is one for each place,
  // which keeps it itself.
  const saveShown = useCallback(
    async (_: string, ids: readonly string[]) => {
      await getClient().syncSetShown(ids)
      change((now) => ({ ...now, ids: [...ids] }))
    },
    [change],
  )
  const saveKept = useCallback(
    async (at: string, ids: readonly string[]) => {
      await getClient().syncSetKept(at, ids)
      change((now) => ({
        ...now,
        places: now.places.map((p) => (p.id === at ? { ...p, keeps: [...ids] } : p)),
      }))
    },
    [change],
  )
  const savedShown = useMemo(() => ({ [APP]: shown?.ids }), [shown])
  const savedKept = useMemo(
    () => Object.fromEntries((shown?.places ?? []).map((p) => [p.id, p.keeps])),
    [shown],
  )
  const notShown = useLeftOut(savedShown, saveShown)
  const kept = useLeftOut(savedKept, saveKept)

  const build = useCallback(
    (phone: boolean): FlowPlace[] => {
      if (!around) return []
      const all = Object.values(accounts).filter((a) => !movedTo(a))
      const canMove = !!host // the app shows the Cloud by itself after that
      const placeOf = (id: string) => shown?.places.find((p) => p.id === id)
      const here = placeOf(HERE)
      const inCloud = cloudId ? placeOf(cloudId) : undefined
      // Moving is on the map of this computer, and not for what does not show there.
      const pickable = (
        items: FlowItem[],
        { can, move }: { can: boolean; move: boolean },
      ): FlowItem[] =>
        can
          ? items.map((item) => {
              const on = !notShown.ids(APP).includes(item.id)
              return {
                ...item,
                stays: move ? item.stays : undefined,
                move: move && on ? item.move : undefined,
                pick: { on, set: (yes) => notShown.set(APP, item.id, !yes) },
              }
            })
          : items
      // The places that let the app here choose what goes to phones and browsers.
      const givers = (shown?.places ?? [])
        .filter((p) => p.keeps)
        .map((p) => ({
          id: p.id,
          name:
            p.id === HERE
              ? status.device_name || td('This computer')
              : placeInText(
                  [host, follow, ...beside, ...around.sources].find((s) => s?.id === p.id)?.name ??
                    'Cloud',
                ),
          items:
            p.id === HERE && !status.web_access
              ? []
              : [
                  ...chatItems(p.accounts),
                  ...(p.web_mail ? boxItems(p.mailboxes) : []),
                  ...p.calendars,
                ],
          off: kept.ids(p.id),
        }))
      const forPhones = (items: FlowItem[], at: string): FlowItem[] =>
        items.map(({ move: _, stays: __, ...item }) => ({
          ...item,
          ...(placeOf(at)?.keeps && { pick: choice(item, at, givers, kept) }),
        }))
      const own = (items: FlowItem[]): FlowItem[] =>
        phone ? forPhones(items, HERE) : pickable(items, { can: !!here?.can, move: true })
      const ofCloud = (items: FlowItem[]): FlowItem[] =>
        phone && cloudId
          ? forPhones(items, cloudId)
          : pickable(items, { can: !!inCloud?.can, move: false })

      const ownChats: FlowItem[] = (
        here
          ? chatItems(here.accounts)
          : follow && !follow.here
            ? status.networks
                .filter((n) => n.here)
                .map((n) => ({
                  id: n.account_id ?? n.key,
                  name: n.handle || n.name,
                  network: n.network,
                  handle: n.handle,
                }))
            : chatItems(all.filter((a) => !a.from && (!follow || a.aside)))
      ).map((n) => (canMove && n.network ? { ...n, move: () => setMoving(n.network!) } : n))
      const ownMail: FlowItem[] = (here?.mailboxes ?? boxes.filter((b) => !b.in_cloud)).map(
        (box) => {
          const place = around.mail?.here.find((b) => b.id === box.id)
          const item = { id: box.id, name: box.name, box }
          if (combined && around.mail?.can && canMoveFromMap(box, place, around.mail.destination))
            return {
              ...item,
              move: () => useStore.getState().openDialog({ type: 'mail-cloud', id: box.id }),
            }
          if (place?.error && !place.outlook) return { ...item, stays: td(place.error) }
          return box.kind === 'web' && !canGoToCloud(box)
            ? { ...item, stays: 'A mailbox in its own web page cannot go to the Cloud.' }
            : item
        },
      )
      const ownCalendars: FlowItem[] = (here?.calendars ?? around.calendar?.here ?? []).map(
        (c) => ({
          id: c.id,
          name: c.name,
          ...(combined &&
            around.calendar?.name && {
              move: () => useStore.getState().openSettings('devices', 'move-calendars'),
            }),
        }),
      )
      const cloudCalendars: FlowItem[] = agenda?.server
        ? (inCloud?.calendars ?? agenda.accounts).map((c) => ({ id: c.id, name: c.name }))
        : []

      const isBeside = (id: string): boolean => beside.some((b) => b.id === id)
      const followed = (id: string, name: string): FlowItem[] => {
        const there = placeOf(id)
        if (there) return chatItems(there.accounts)
        return follow?.id === id
          ? chatItems(all.filter((a) => !a.aside && !a.from))
          : status.networks
              .filter((n) => n.devices.includes(name))
              .map((n) => ({
                id: n.key,
                name: n.handle || n.name,
                network: n.network,
                handle: n.handle,
              }))
      }

      const list: FlowPlace[] = []
      const unnamed = 'Cloud'
      if (cloudId) {
        const name = host?.name ?? (follow?.id === cloudId ? follow.name : unnamed)
        const mail = ofCloud(boxItems(inCloud?.mailboxes ?? boxes.filter((b) => b.in_cloud)))
        list.push({
          id: cloudId,
          name: placeTitle(name),
          cloud: true,
          note: 'Works while your computers are off',
          fixed:
            phone && shown ? whyFixed(inCloud, combined || isBeside(cloudId), true) : undefined,
          streams: [
            {
              kind: 'chats',
              state: phone || combined ? 'on' : 'off',
              items: ofCloud(followed(cloudId, name)),
              ...(!phone && {
                onChange: async (on: boolean) => {
                  if (!on) return show('', false)
                  // The computer that showed until now stays in sight.
                  if (follow) await showBeside([...beside.map((b) => b.id), follow.id])
                  await show(cloudId, true)
                },
              }),
            },
            combined || phone
              ? { kind: 'mail', state: mail.length > 0 || !combined ? 'on' : 'none', items: mail }
              : {
                  kind: 'mail',
                  state: 'off',
                  items: [],
                  why: 'Comes along with the chats of the Cloud.',
                },
            {
              kind: 'calendars',
              state: cloudCalendars.length > 0 ? 'on' : 'none',
              items: ofCloud(cloudCalendars),
            },
          ],
        })
      } else if (around.cloud?.available)
        list.push({
          id: 'cloud',
          name: unnamed,
          cloud: true,
          away: true,
          note: 'Not turned on',
          streams: [
            {
              kind: 'chats',
              state: 'ask',
              items: [],
              why: 'With the Cloud your chats, mail and calendars also work while your computers are off.',
              act: {
                label: 'Look at the Cloud',
                run: () => useStore.getState().openSettings('devices', 'cloud'),
              },
            },
          ],
        })

      const access = status.web_access ?? false
      const chats: FlowStream = phone
        ? {
            kind: 'chats',
            state: access ? 'on' : 'off',
            items: own(ownChats),
            empty: !!here && ownChats.length === 0,
            onChange: (on) => open({ web_access: on }),
            why: !access
              ? 'Your phone and browsers cannot reach this computer.'
              : here && ownChats.length === 0
                ? NONE
                : cloudId
                  ? 'You choose on each phone or browser whether they stand beside those of the Cloud.'
                  : undefined,
          }
        : {
            kind: 'chats',
            state: !follow || follow.here ? 'on' : 'off',
            items: own(ownChats),
            ...(here && ownChats.length === 0 && { empty: true, why: NONE }),
            ...(follow && { onChange: (on: boolean) => show(follow.id, on) }),
          }
      const mail: FlowStream = !phone
        ? { kind: 'mail', state: ownMail.length > 0 ? 'on' : 'none', items: own(ownMail) }
        : ownMail.length === 0
          ? { kind: 'mail', state: 'none', items: [] }
          : {
              kind: 'mail',
              state: !access || !status.web_mail ? 'off' : cloudId && !combined ? 'ask' : 'on',
              items: own(ownMail),
              ...(status.web_mail !== undefined && {
                onChange: (on: boolean) => (on ? allowMail() : open({ web_mail: false })),
                open: async (first: () => Promise<void>) => allowMail(first),
              }),
              ...(access &&
                status.web_mail &&
                cloudId &&
                !combined && {
                  why: 'This computer does not show the Cloud yet, so the two cannot be together on your phone.',
                  act: { label: 'Put them together', run: () => show(cloudId, true) },
                }),
            }
      const unnamedHere = 'This computer'
      const taken = around.calendar?.there ?? false
      const calendars: FlowStream = {
        kind: 'calendars',
        state: ownCalendars.length === 0 ? 'none' : taken || (phone && !access) ? 'off' : 'on',
        items: taken ? ownCalendars : own(ownCalendars),
        ...(ownCalendars.length > 0 &&
          taken && { why: 'The calendars of the Cloud show instead.' }),
        ...(phone &&
          !taken &&
          !access && {
            open: async (first: () => Promise<void>) => {
              await first()
              await open({ web_access: true })
            },
          }),
      }
      list.push({
        id: 'here',
        name: status.device_name || unnamedHere,
        cloud: false,
        note: phone ? 'Shows while this computer is on' : 'This computer',
        rename: () => setRenaming(true),
        streams: [chats, mail, calendars],
      })

      for (const s of [...around.sources, ...(follow ? [follow] : []), ...beside]) {
        if (list.some((p) => p.id === s.id)) continue
        const there = placeOf(s.id)
        const main = follow?.id === s.id
        const on = main || beside.some((b) => b.id === s.id)
        const ids = beside.map((b) => b.id).filter((id) => id !== s.id)
        const items = followed(s.id, s.name)
        const reached = around.sources.some((f) => f.id === s.id)
        if (phone) {
          list.push({
            id: s.id,
            name: placeTitle(s.name),
            cloud: s.always_on ?? false,
            away: !reached,
            note: reached ? 'Shows while that computer is on' : 'It cannot be reached right now.',
            fixed: shown ? whyFixed(there, on, s.always_on ?? false) : undefined,
            streams: elsewhere(there, items, reached, !!cloudId, (list) => forPhones(list, s.id)),
          })
          continue
        }
        list.push({
          id: s.id,
          name: placeTitle(s.name),
          cloud: s.always_on ?? false,
          away: !reached,
          note: reached ? 'On now' : 'It cannot be reached right now.',
          streams: [
            {
              kind: 'chats',
              state: on ? 'on' : 'off',
              waits: !reached,
              empty: !!there && items.length === 0,
              items: pickable(items, { can: !!there?.can, move: false }),
              onChange: (yes) =>
                yes ? showBeside([...ids, s.id]) : main ? show('', false) : showBeside(ids),
              why: !on
                ? undefined
                : there && items.length === 0
                  ? NONE
                  : reached
                    ? FILLS_IN
                    : 'Its chats show here by themselves once it is on, with Atrium running.',
            },
          ],
        })
      }
      return list
    },
    [
      around,
      accounts,
      boxes,
      agenda,
      follow,
      beside,
      status,
      host,
      cloudId,
      combined,
      shown,
      notShown,
      kept,
    ],
  )

  const here = useMemo(() => build(false), [build])
  const phone = useMemo(() => build(true), [build])
  if (!around) return null
  return {
    here,
    phone,
    cloudId,
    cloudKeeps: !!cloudId && !!savedKept[cloudId],
    dialogs: (
      <>
        {renaming && (
          <RenameComputerDialog
            name={status.device_name ?? ''}
            onClose={() => setRenaming(false)}
          />
        )}
        {moving && host && <MoveDialog to={host} only={moving} onClose={() => setMoving(null)} />}
      </>
    ),
  }
}

/** The map in the app: what shows on this computer, and what on a phone and in browsers. */
export function ComputerMap({ status, view }: { status: SyncStatus; view: ComputerView }) {
  const [at, setAt] = useState<'here' | 'phone'>('here')
  const { cloudId, cloudKeeps } = view
  const follow = status.follow
  const beside = useMemo(() => status.beside ?? [], [status.beside])
  const combined = !!cloudId && follow?.id === cloudId
  const mailToo = !!status.web_access && !!status.web_mail
  const screen = useMemo((): FlowScreen => {
    if (at === 'here') {
      const names = [
        ...(follow ? [placeInText(follow.name)] : []),
        ...(!follow || follow.here ? [td('this computer')] : []),
        ...beside.map((b) => placeInText(b.name)),
      ]
      return {
        kind: 'computer',
        title: 'This computer',
        text:
          names.length > 1
            ? `You see ${names.slice(0, -1).join(', ')} and ${names.at(-1)} together.`
            : follow
              ? isCloudName(follow.name)
                ? 'You see the chats of the Cloud.'
                : `You see the chats of ${follow.name}.`
              : 'You see what is on this computer.',
      }
    }
    return {
      kind: 'phone',
      title: 'Phone and browsers',
      text: cloudId
        ? combined && mailToo
          ? 'The Cloud always works. While this computer is on, its mailboxes stand beside those of the Cloud.'
          : 'You see what is in the Cloud.'
        : status.web_access
          ? 'You see this computer, while it is on.'
          : 'You see nothing yet.',
    }
  }, [at, follow, beside, cloudId, combined, mailToo, status.web_access])

  return (
    <FlowMap
      places={at === 'here' ? view.here : view.phone}
      screen={screen}
      hint={
        at === 'here'
          ? 'Click a name to leave it out of Atrium on this computer, or to bring it back. Your phones, browsers and other computers stay as they are.'
          : cloudId && !cloudKeeps
            ? 'Click a name to keep it off every phone and browser, or to let it in again. What you connect later goes along by itself. What shows of the Cloud, you choose on the phone or in the browser itself.'
            : 'Click a name to keep it off every phone and browser, or to let it in again. What you connect later goes along by itself.'
      }
    >
      <Segmented
        label="Where you look"
        value={at}
        onChange={setAt}
        options={[
          { value: 'here', label: 'This computer' },
          { value: 'phone', label: 'Phone and browsers' },
        ]}
      />
    </FlowMap>
  )
}

/** Whether it goes to phones and browsers. When it could also come from another place, it asks. */
function choice(
  item: FlowItem,
  at: string,
  places: readonly { id: string; name: string; items: FlowItem[]; off: readonly string[] }[],
  kept: LeftOut,
): NonNullable<FlowItem['pick']> {
  const on = !kept.ids(at).includes(item.id)
  return {
    on,
    only: (yes) => kept.set(at, item.id, !yes),
    set: async (yes) => {
      const more = yes
        ? []
        : alsoOn(
            item,
            places.filter((p) => p.id !== at),
          )
      if (more.length === 0) return kept.set(at, item.id, !yes)
      const here = places.find((p) => p.id === at)?.name ?? ''
      const names = [here, ...more.map((m) => m.place.name)]
      useStore.getState().openDialog({
        type: 'confirm',
        title: `Keep ${item.name} off all phones and browsers?`,
        text: 'It is in more than one place. As long as one of them gives it, it still shows on your phones and in your browsers.',
        action: 'Keep it off',
        choices: [
          { id: 'all', label: 'Everywhere', text: names.join(', ') },
          { id: 'one', label: `Only what comes from ${here}`, text: 'The rest keeps showing.' },
        ],
        run: async (_, which) => {
          const rest = which === 'one' ? [] : more
          await Promise.all([
            kept.set(at, item.id, true),
            ...rest.flatMap((m) => m.ids.map((id) => kept.set(m.place.id, id, true))),
          ])
        },
      })
    },
  }
}

/** Why it cannot be chosen here what a place gives to phones and browsers. */
function whyFixed(
  there: SyncShownPlace | undefined,
  showsHere: boolean,
  cloud: boolean,
): string | undefined {
  if (there?.keeps) return undefined
  if (!there)
    return showsHere
      ? undefined // it does not answer now
      : 'To choose here what of it shows, first turn it on under “This computer”.'
  return cloud
    ? 'This needs an update first. Until then you choose on the phone or in the browser itself what shows of it.'
    : 'Update Atrium on that computer to choose here what of it shows.'
}

/** What another computer gives to a phone and browsers. That computer keeps the choice. */
function elsewhere(
  there: SyncShownPlace | undefined,
  chats: FlowItem[],
  reached: boolean,
  cloud: boolean,
  choices: (items: FlowItem[]) => FlowItem[],
): FlowStream[] {
  const state = reached ? 'on' : 'off'
  const kept = there?.kept
  const streams: FlowStream[] = [
    {
      kind: 'chats',
      state: there && chats.length === 0 ? 'none' : state,
      items: choices(chats),
      why: keptText(kept?.chats, false),
    },
  ]
  if (there?.web_mail && there.mailboxes.length > 0)
    streams.push({
      kind: 'mail',
      state,
      items: choices(boxItems(there.mailboxes)),
      why: keptText(kept?.mail, false),
    })
  if (there && !cloud && there.calendars.length > 0)
    streams.push({
      kind: 'calendars',
      state,
      items: choices(there.calendars),
      why: keptText(kept?.calendars, false),
    })
  const first = streams.find((s) => s.state !== 'none')
  if (first && reached && !there?.keeps)
    // An older one, or one that the app here does not show.
    first.why ??= there
      ? 'Update Atrium on that computer to choose here what of it shows.'
      : 'To choose here what of it shows, first turn it on under “This computer”.'
  return streams
}
