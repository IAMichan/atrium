import { viaName } from '@/lib/accounts'
import { useHome } from '@/lib/home'
import type { CoreConnection, CoreStatus } from '@shared/ipc'
import type { StreamHandle } from '@/api/client'
import { Both } from '@/api/both'
import { createHttpClient, directTransport, type AtriumClient, type Transport } from '@/api/http'
import { getClient, setClient } from '@/api/session'
import type {
  AgentAppCall,
  AgentRequest,
  AgentTrigger,
  Announcement,
  Call,
  Chat,
  ChatFilter,
  HistoryImport,
  LoginStep,
  Message,
  ChangeRefused,
  NewReaction,
  Reminder,
  StreamEvent,
  VoiceAsk,
  VoiceJob,
} from '@/api/types'
import { atriumInUse, busyPlace, showNotice } from '@/lib/front'
import { isPane, leads, startPlace } from '@/lib/page'
import { noticeTag } from '@shared/noticeTag'
import { clearNotification, notify as notifyComputer } from '@/lib/notify'
import { wasShown } from '@/lib/shown'
import { codeToCopy, shouldNotify } from '@/lib/chats'
import { networkInfo } from '@/lib/networks'
import { notificationText, notificationTitle, reactionText, sentPhoto } from '@/lib/notification'
import { announceMessage } from '@/lib/arrivals'
import { isQuiet } from '@/lib/prefs'
import { td } from '@/lib/i18n'
import { loadLater } from '@/lib/later'
import { withHistory } from '@/lib/history'
import { isSwitching, settleSample } from '@/lib/sample'
import { playSound } from '@/lib/sound'
import { applyEvent, applyEvents, indexById, patchPast } from './reducers'
import { useCalendar } from './calendar'
import { chatKey } from './conversations'
import { isLockedChat } from '@/lib/chatList'
import { conversationByKey, conversationKeyOfChat } from './selectors'
import { answerAgentApp } from './agentApp'
import { useHands } from '@/lib/handsfree'
import { autoText } from '@/lib/voiceText'
import { isWebVersion } from '@/lib/web'
import { useCalls } from '@/calls'
import { coderChanged } from '@/lib/coders'
import type { Get, Set } from './slice'
import type { Actions, AppState } from './types'

/** The chat that an extra page opens with. */
const startChat = (): string | undefined =>
  startPlace?.view === 'inbox' ? startPlace.key : undefined

type ConnectionActions = Pick<
  Actions,
  'connect' | 'retryCore' | 'loadAll' | 'showCopy' | 'handleEvent'
>

const TYPING_TTL_MS = 8000

let stream: StreamHandle | null = null
let sessionToken: string | null = null
let initialLoadStarted = false
/** Events that arrive while a full load is in flight; applied again on top of its snapshot. */
let loadsInFlight = 0
let duringLoad: StreamEvent[] = []
let limitTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Stream events wait here and are applied together, once per frame. A burst of hundreds of
 * messages then costs one store update and one render. A timer covers a covered or minimised
 * window, where frames do not run, so nothing is shown late or lost when it comes back.
 */
let queue: StreamEvent[] = []
let queuedIds = new Set<string>()
let flushScheduled = false

/** Until when events can be old ones, repeated after the connection was lost. */
let repeatsUntil = 0
const REPEAT_MS = 2000

/** Show a small first screen, then use the largest pages the core accepts. */
const FIRST_SCREEN = 50
const CHAT_PAGE = 1000

/**
 * A message from before what is loaded of its chat, such as an old photo that came in. Added on its
 * own it would leave a gap: older messages load from the oldest one that is there.
 */
export function isBeyond(state: AppState, event: StreamEvent): boolean {
  if (event.type !== 'message.upserted') return false
  const message = event.data as Message
  // Updates are read a whole day at once, and arrive from the newest person to the oldest.
  if (state.chats[message.chat_id]?.kind === 'status') return false
  const list = state.messages[message.chat_id]
  if (list?.some((m) => m.id === message.id)) return false
  const key = conversationKeyOfChat(state, message.chat_id)
  const line = key ? state.timelines[key] : undefined
  const own = state.timelines[chatKey(message.chat_id)] // this account shown on its own
  // All of it is there.
  if ([line, own].some((t) => t?.status === 'ready' && !t.hasMore)) return false
  const from = list?.[0]?.timestamp ?? state.chats[message.chat_id]?.last_message?.timestamp
  return from !== undefined && message.timestamp < from
}

/** Per loaded timeline that is on screen, when its newest message was sent. */
function newestLoaded(state: AppState): Record<string, number> {
  const key = state.activeKey ?? state.soloKey
  if (!key) return {}
  const chatIds = conversationByKey(state, key, Date.now())?.chatIds ?? []
  const newest = (ids: string[]): number =>
    Math.max(
      0,
      ...ids.flatMap((id) =>
        (state.messages[id] ?? [])
          .filter((m) => !m.id.startsWith('pending:'))
          .map((m) => m.timestamp),
      ),
    )
  const lines = [
    [key, newest(chatIds)] as const,
    ...chatIds.map((id) => [chatKey(id), newest([id])] as const),
  ]
  return Object.fromEntries(lines.filter(([k]) => state.timelines[k]?.status === 'ready'))
}

/** Each list has its own cursor. Neither has to wait for the other or for the networks. */
async function fetchChats(
  client: AtriumClient,
  filter: ChatFilter,
  cursor?: string,
  onPage?: (chats: Chat[]) => void,
): Promise<Chat[]> {
  const chats: Chat[] = []
  do {
    const result = await client.chats({ filter, cursor, limit: CHAT_PAGE })
    if (onPage) onPage(result.chats)
    else chats.push(...result.chats)
    if (result.next_cursor === cursor) break
    cursor = result.next_cursor
  } while (cursor)
  return chats
}

function omitAll(chats: Record<string, Chat>, ids: string[]): Record<string, Chat> {
  const out = { ...chats }
  for (const id of ids) delete out[id]
  return out
}

export function createConnectionActions(set: Set, get: Get): ConnectionActions {
  function flushEvents(): void {
    flushScheduled = false
    if (queue.length === 0) return
    const batch = queue
    queue = []
    queuedIds = new Set()
    set((s) => {
      const beyond = new Set(batch.filter((e) => isBeyond(s, e)))
      const next = applyEvents(
        s,
        batch.filter((e) => !beyond.has(e)),
      )
      // Too old for the newest messages, but it can be what the old window shows.
      const old = [...beyond].map((e) => e.data as Message)
      return { ...next, past: patchPast(next.past, old) }
    })
  }

  function enqueue(event: StreamEvent): void {
    queue.push(event)
    // A hidden phone can still receive a read while animation frames and timers are suspended.
    if (
      globalThis.document?.hidden &&
      ((event.type === 'chat.updated' && (event.data as Chat).unread_count === 0) ||
        event.type === 'chats.updated')
    ) {
      flushEvents()
      return
    }
    if (flushScheduled) return
    flushScheduled = true
    requestAnimationFrame(flushEvents)
    setTimeout(flushEvents, 50)
  }

  /**
   * The window shows the newest chats as soon as they are there. Older chats, and the networks
   * (which can still be starting), come in behind it.
   */
  async function firstLoad(client: AtriumClient): Promise<void> {
    // Wave 1: fetch accounts, first screen of chats, contacts and labels in one round-trip
    // (falling back to 4 separate calls for older cores or multi-source Both transport).
    let accounts: Awaited<ReturnType<AtriumClient['accounts']>>
    let first: Awaited<ReturnType<AtriumClient['chats']>>
    let contacts: Awaited<ReturnType<AtriumClient['contacts']>>
    let labels: Awaited<ReturnType<AtriumClient['labels']>>
    let contactsPartial = false
    try {
      const boot = await client.bootstrap(FIRST_SCREEN)
      accounts = boot.accounts
      first = { chats: boot.chats, next_cursor: boot.next_cursor }
      contacts = boot.contacts
      contactsPartial = !!boot.contacts_partial
      labels = boot.labels
    } catch {
      ;[accounts, first, contacts, labels] = await Promise.all([
        client.accounts(),
        client.chats({ filter: 'inbox', limit: FIRST_SCREEN }),
        client.contacts(),
        client.labels(),
      ])
    }
    flushEvents() // events seen before the snapshot must not land on top of it
    set((s) => {
      const next = {
        ...s,
        accounts: indexById(accounts),
        chats: { ...s.chats, ...indexById(first.chats) },
        contacts: indexById(contacts),
        labels: indexById(labels),
        loaded: true,
        loadError: null,
      }
      return duringLoad.length > 0 ? applyEvents(next, duringLoad) : next
    })
    // The first picture with chats in it; scripts/startup.mjs measures up to here.
    requestAnimationFrame(() => {
      performance.mark('atrium:list')
      loadLater()
    })
    const openWanted = (): void => {
      const { activeKey, soloKey, timelines } = get()
      const key = activeKey ?? soloKey ?? startChat()
      if (key && !timelines[key]) get().openConversation(key)
    }
    if (get().copied) {
      // What the browser kept of the chats makes room too, and so does what could not load. The open
      // one stays while it loads.
      const { activeKey } = get()
      set((s) => ({
        timelines: Object.fromEntries(
          Object.entries(s.timelines).filter(
            ([k, t]) => k === activeKey || (t.missed === undefined && t.status !== 'error'),
          ),
        ),
      }))
      if (activeKey && get().timelines[activeKey]) void get().loadTimeline(activeKey)
    }
    openWanted()

    // Wave 2: background state & secondary screens start only after the first screen is rendered.
    void useCalls.getState().load()
    if (!get().soloKey) {
      if (leads(get())) {
        if (!isWebVersion) void get().loadAgentRequests()
        void useHands.getState().connected()
      }
      void get().loadMail()
      void useCalendar.getState().load()
    }
    const behind = Promise.all([
      contactsPartial
        ? client.contacts().then((list) => {
            flushEvents()
            set((s) => {
              const next = { ...s, contacts: { ...s.contacts, ...indexById(list) } }
              return duringLoad.length > 0 ? applyEvents(next, duringLoad) : next
            })
          })
        : Promise.resolve(),
      client.networks().then((list) => set({ networks: indexById(list) })),
      client.suggestions().then((suggestions) => set({ suggestions })),
      client.health().then((health) => set({ health })),
      Promise.all([client.reminders(), client.scheduled()]).then(([reminders, scheduled]) => {
        flushEvents()
        set({ reminders: indexById(reminders), scheduled: indexById(scheduled) })
        set((s) => applyEvents(s, duringLoad))
      }),
    ])
    behind.catch(() => undefined) // reported by the await below, also when the chats fail first

    const { copied } = get()
    const seen = copied ? new Set(first.chats.map((c) => c.id)) : null
    const adoptPage = (page: Chat[]): void => {
      if (page.length === 0) return
      if (copied && seen) {
        for (const c of page) seen.add(c.id)
        set((s) => {
          const next: Record<string, Chat> = { ...indexById(page), ...s.chats }
          for (const c of page) if (copied.has(c.id)) next[c.id] = c
          return { chats: next }
        })
      } else {
        get().adoptChats(page)
      }
    }
    const [, later] = await Promise.all([
      first.next_cursor ? fetchChats(client, 'inbox', first.next_cursor, adoptPage) : [],
      fetchChats(client, 'later'),
    ])
    flushEvents()
    if (copied && seen) {
      // What was kept from last time makes room for how it is now, also when that is: gone.
      const old = [...copied].filter((id) => !seen.has(id))
      set((s) => ({ chats: omitAll(s.chats, old), copied: null }))
    }
    get().adoptChats(later)
    set((s) => applyEvents(s, duringLoad))
    openWanted() // a window for one chat can be waiting for an older one
    if (!get().soloKey) void get().findArchived()
    await get().readStatuses()
    await behind
  }

  async function startSession(client: AtriumClient, token: string): Promise<void> {
    stream?.close()
    stream = null
    initialLoadStarted = false
    sessionToken = token
    setClient(client)
    set((s) => ({ coreStatus: 'ready', epoch: s.epoch + 1, loadError: null }))
    // Subscribe first, load second: nothing that happens in between can be missed.
    stream = client.openStream({
      onEvent: (event) => {
        if (event.type === 'history.updated' || event.type === 'history.network') {
          const news = event.data as HistoryImport
          set((s) => (s.history ? { history: withHistory(s.history, news) } : s))
          return
        }
        if (event.type === 'rules.updated') {
          set((s) => ({ rulesVersion: s.rulesVersion + 1 }))
          return
        }
        if (event.type === 'typed.updated') {
          const { chat_id: id } = event.data as { chat_id: string }
          set((s) => ({
            typedVersions: { ...s.typedVersions, [id]: (s.typedVersions[id] ?? 0) + 1 },
          }))
          return
        }
        if (event.type === 'hello') {
          // Also when loading failed: what could not be reached then can be now.
          if ((event.data as { resync?: boolean }).resync || get().loadError) void get().loadAll()
          return
        }
        get().handleEvent(event)
      },
      onStatus: (status) => {
        if (status === 'open' && initialLoadStarted) repeatsUntil = Date.now() + REPEAT_MS
        set({ streamOpen: status === 'open' })
        if (status === 'connecting' || initialLoadStarted) return
        initialLoadStarted = true
        void get().loadAll()
      },
    })
    // Start loading immediately in parallel with stream handshake instead of waiting for onopen:
    // firstLoad() buffers any stream events that arrive during the load, and any early prefetched
    // bootstrap response on Web can be consumed right away.
    if (!initialLoadStarted) {
      initialLoadStarted = true
      void get().loadAll()
    }
  }

  /**
   * Shows a notification, when the settings and the chat allow it. Each message and
   * each reaction has its own. Whoever is busy in Atrium gets it there, without a sound, unless that
   * chat is open.
   */
  function notify(message: Message, chat: Chat, isNew: boolean, reaction?: NewReaction): void {
    const state = get()
    const now = Date.now()
    const wanted = shouldNotify({
      isNew,
      message,
      chat,
      now,
      enabled: true,
      channels: state.prefs.channelsInInbox,
      labels: state.labels,
    })
    if (!wanted) return
    const place = busyPlace()
    if (place && !reaction) wasShown([message.id])
    if (!state.prefs.notifications || isQuiet(state.prefs, now)) return
    const key = conversationKeyOfChat(state, chat.id) ?? ''
    if (place?.open.includes(key)) return
    if (!place) playSound(state.prefs.chats[key]?.sound ?? state.prefs.sound)
    const preview = state.prefs.notificationPreview
    const network = networkInfo(state.networks, chat.network)
    const via = viaName(state.accounts, chat.account_id, network.name)
    const text = reaction
      ? reactionText(reaction, chat, preview)
      : notificationText(message, chat, preview)
    const about = reaction ? `${message.id}#${reaction.name}` : message.id
    // Of a locked chat it says that there is something, and not from whom.
    const locked = isLockedChat(state.chats, chat.id)
    const payload = {
      title: locked ? 'Atrium' : notificationTitle(chat, via, preview ? message.alert?.word : ''),
      body: locked
        ? 'New message in a locked chat'
        : [...text].length > 300
          ? `${[...text].slice(0, 300).join('')}…`
          : text,
      chatId: chat.id,
      // That a call was missed takes the place of that it rings (features/Calls.tsx).
      tag: message.call ? chat.id : noticeTag(chat.id, about),
    }
    const face = {
      name: chat.title,
      seed: chat.contact_id ?? chat.id,
      url: chat.avatar_url || message.sender.avatar_url,
      network: chat.network,
    }
    if (locked)
      return place ? showNotice(place, { ...payload, key, locked: true }) : notifyComputer(payload)
    if (place) return showNotice(place, { ...payload, key, face, accountId: chat.account_id })
    notifyComputer(payload, undefined, face, preview && !reaction ? sentPhoto(message) : undefined)
  }

  function onCoreStatus(status: CoreStatus): void {
    // The page loads again in a moment; until then it must not mix the two sets of chats.
    if (isSwitching()) return
    switch (status.state) {
      case 'starting':
        set({ coreStatus: 'connecting' })
        break
      case 'restarting':
        stream?.close()
        stream = null
        set({
          coreStatus: 'restarting',
          coreMessage: status.reason,
          streamOpen: false,
        })
        break
      case 'failed':
        set({ coreStatus: 'failed', coreMessage: status.message })
        break
      case 'ready':
        if (status.connection.token !== sessionToken) void adopt(status.connection)
        break
    }
  }

  async function adopt(connection: CoreConnection): Promise<void> {
    const sample = !!connection.sample
    // The other windows follow the main one.
    if (window.atrium && leads(get()) && settleSample(sample)) return
    set({ sample })
    sessionToken = connection.token // so nobody starts a second session while this one asks
    const client = await clientFor(connection)
    // The core started again meanwhile.
    if (sessionToken === connection.token) await startSession(client, connection.token)
  }

  /** The client for the chats that the app shows: those of one Atrium, or with this computer beside it. */
  async function clientFor(connection: CoreConnection): Promise<AtriumClient> {
    const client = createHttpClient(connection)
    // A core without sync, or one that is not ready yet: the page starts as it always did.
    const status = await client.syncStatus().catch(() => null)
    const here = !!status?.follow?.here
    const beside = status?.beside ?? []
    if (!here && !beside.length) return client
    let chats: Transport = directTransport(connection)
    if (here) chats = new Both(chats, directTransport(connection, 'here'), true)
    for (const { id, name } of beside)
      chats = new Both(chats, directTransport(connection, { computer: id }), false, name)
    return createHttpClient(connection, chats)
  }

  return {
    async connect(client) {
      if (client) return startSession(client, crypto.randomUUID())
      const bridge = window.atrium
      if (!bridge) {
        // npm run dev:web: a browser tab next to a demo core.
        const dev = import.meta.env.VITE_ATRIUM_CORE as string | undefined
        if (dev) await adopt(JSON.parse(dev) as CoreConnection)
        else set({ coreStatus: 'failed', coreMessage: 'Open Atrium as a desktop app.' })
        return
      }
      bridge.onCoreStatus(onCoreStatus)
      try {
        const connection = await bridge.getConnection()
        // The status above can have said it first: a second session would load everything again.
        if (connection.token !== sessionToken) await adopt(connection)
      } catch (error) {
        set({
          coreStatus: 'failed',
          coreMessage: error instanceof Error ? error.message : 'Could not start the core',
        })
      }
    },

    async retryCore() {
      set({ coreStatus: 'connecting', coreMessage: '' })
      await window.atrium?.restartCore()
    },

    showCopy({ accounts, chats, contacts, labels, archived }) {
      set({
        accounts: indexById(accounts),
        chats: indexById(chats),
        contacts: indexById(contacts),
        labels: indexById(labels),
        copied: new Set(chats.map((c) => c.id)),
        hadArchived: !!archived,
        loaded: true,
      })
    },

    async loadAll() {
      const client = getClient()
      // Read before anything newer comes in: up to here, what is loaded has no holes.
      const upTo = newestLoaded(get())
      loadsInFlight += 1
      try {
        if (!get().loaded || get().copied) {
          await firstLoad(client)
          return
        }
        void useCalls.getState().load()
        if (!get().soloKey) {
          if (leads(get())) {
            if (!isWebVersion) void get().loadAgentRequests()
            void useHands.getState().connected()
          }
          void get().loadMail()
          void useCalendar.getState().load()
        }
        const [
          networks,
          accounts,
          inbox,
          later,
          contacts,
          suggestions,
          health,
          labels,
          reminders,
          scheduled,
        ] = await Promise.all([
          client.networks(),
          client.accounts(),
          fetchChats(client, 'inbox'),
          fetchChats(client, 'later'),
          client.contacts(),
          client.suggestions(),
          client.health(),
          client.labels(),
          client.reminders(),
          client.scheduled(),
        ])
        // The list is already on screen (after a lost connection): replace it in one go, so
        // the older chats do not disappear for a moment.
        // The snapshot has no archived chats; keep the ones that were opened.
        flushEvents() // events seen before the snapshot must not land on top of it
        const archived = Object.values(get().chats).filter((c) => c.archived)
        set({
          networks: indexById(networks),
          accounts: indexById(accounts),
          chats: indexById([...archived, ...inbox, ...later]),
          contacts: indexById(contacts),
          suggestions,
          health,
          labels: indexById(labels),
          reminders: indexById(reminders),
          scheduled: indexById(scheduled),
          loadError: null,
        })
        set((s) => applyEvents(s, duringLoad))
        if (!get().soloKey) void get().findArchived()
        const key = get().activeKey ?? get().soloKey
        const lanes = key
          ? (conversationByKey(get(), key, Date.now())?.chatIds ?? [])
              .map(chatKey)
              .filter((k) => get().timelines[k])
          : []
        // What came in meanwhile is not in the other chats. They load again when they open, and
        // start from what is loaded then, so nothing in between is skipped.
        const open = new Set([key, ...lanes])
        set((s) => ({
          timelines: Object.fromEntries(Object.entries(s.timelines).filter(([k]) => open.has(k))),
        }))
        // The open one, and each of its accounts that was shown on its own.
        for (const k of open) {
          if (!k) continue
          const seen = upTo[k]
          if (seen !== undefined)
            set((s) => {
              const line = s.timelines[k]
              // One that could not be loaded after an earlier time stays at that time.
              return line
                ? { timelines: { ...s.timelines, [k]: { ...line, missed: line.missed ?? seen } } }
                : s
            })
          void get().loadTimeline(k)
        }
      } catch (error) {
        set({ loadError: error instanceof Error ? error.message : 'Could not load your data' })
      } finally {
        loadsInFlight -= 1
        if (loadsInFlight === 0) duringLoad = []
      }
    },

    handleEvent(event: StreamEvent) {
      const state = get()
      if (event.type === 'login.updated') {
        const step = event.data as LoginStep
        if (state.login.step?.login_id === step.login_id) {
          set({ login: { ...state.login, step } })
        }
        return
      }
      if (event.type === 'source.changed') {
        // Everything on screen came from somewhere else. Unsent text goes out or is kept first.
        location.reload()
        return
      }
      if (event.type === 'web.limit') {
        // Something may not be here any more, or may be here again. Both Atriums can say so at once.
        clearTimeout(limitTimer)
        limitTimer = setTimeout(() => {
          void get()
            .loadAll()
            .then(() =>
              set((s) => ({
                chats: Object.fromEntries(
                  Object.entries(s.chats).filter(([, chat]) => s.accounts[chat.account_id]),
                ),
              })),
            )
        }, 250)
        return
      }
      if (event.type === 'calendar.changed') {
        if (!state.soloKey) useCalendar.getState().changed()
        return
      }
      if (event.type.startsWith('mail.')) {
        if (useHome.getState().mailWithChats) state.mailEvent(event, Date.now() < repeatsUntil)
        return
      }
      if (event.type === 'status.seen') {
        state.adoptStatusSeen((event.data as { seen: Record<string, number> }).seen)
        return
      }
      if (event.type === 'call.updated') {
        useCalls.getState().changed(event.data as Call)
        return
      }
      if (event.type === 'coder.updated') {
        coderChanged((event.data as { chat_id: string }).chat_id)
        return
      }
      if (event.type === 'agent.request') {
        if (leads(state)) state.agentRequestChanged(event.data as AgentRequest)
        return
      }
      if (event.type === 'agent.trigger') {
        const { problem, paused, chat } = event.data as AgentTrigger
        // What waits goes by itself later; only what needs the person is worth a word.
        if (problem && !problem.startsWith('Waits') && leads(state))
          state.showToast(`${chat}: ${td(problem)}`, { tone: paused ? 'error' : undefined })
        return
      }
      if (event.type === 'handsfree.say') {
        if (leads(state)) useHands.getState().announced(event.data as Announcement)
        return
      }
      if (event.type === 'handsfree.ask') {
        void useHands.getState().asked(event.data as VoiceAsk)
        return
      }
      if (event.type === 'handsfree.job') {
        useHands.getState().jobChanged(event.data as VoiceJob)
        return
      }
      if (event.type === 'agent.app') {
        // One page answers: the main one.
        if (leads(state)) void answerAgentApp(event.data as AgentAppCall, get, set)
        return
      }
      if (event.type === 'reminder.fired' && leads(state)) {
        const reminder = event.data as Reminder
        const locked = isLockedChat(state.chats, reminder.chat_id)
        const text = locked
          ? 'You asked to be reminded'
          : reminder.note || reminder.text || 'You asked to be reminded'
        const title = locked ? 'Reminder' : `Reminder: ${reminder.chat_title ?? 'chat'}`
        if (!atriumInUse()) {
          notifyComputer({
            title,
            body: state.prefs.notificationPreview ? text : 'You asked to be reminded',
            chatId: reminder.chat_id,
            tag: `reminder:${reminder.id}`, // next to the one of its chat
          })
        }
        state.showToast(title, {
          action: { label: 'Open', run: () => void get().openReminder(reminder) },
        })
        if (!isQuiet(state.prefs, Date.now())) playSound(state.prefs.sound)
      }
      if (event.type === 'message.upserted' && leads(state)) {
        const message = event.data as Message
        const known =
          queuedIds.has(message.id) ||
          !!state.past?.messages.some((m) => m.id === message.id) ||
          state.messages[message.chat_id]?.some(
            (m) =>
              // A line such as "could not be read" did not notify: what takes its place is new.
              (m.id === message.id && m.kind !== 'notice') ||
              (!!message.client_txn_id && m.client_txn_id === message.client_txn_id),
          )
        const chat = state.chats[message.chat_id]
        if (known && message.deleted) clearNotification(noticeTag(message.chat_id, message.id))
        const key = message.agent ? conversationKeyOfChat(state, message.chat_id) : null
        const folded = !!key && !!state.prefs.chats[key]?.hideAgents
        if (chat && !folded) notify(message, chat, !known)
        const code =
          state.prefs.copyCodes && !known && chat && codeToCopy(message, chat, Date.now())
        if (code) {
          if (window.atrium) {
            window.atrium.copyText(code)
            state.showToast('Code copied', { tone: 'done' })
          } else if (isWebVersion && document.hasFocus()) {
            // A browser may refuse this until somebody clicks. The code is in the message then.
            navigator.clipboard?.writeText(code).then(
              () => state.showToast('Code copied', { tone: 'done' }),
              () => undefined,
            )
          }
        }
      }
      if (event.type === 'message.upserted') announceMessage(event.data as Message)
      if (event.type === 'message.upserted') autoText(event.data as Message)
      if (event.type === 'change.refused') {
        const { chat_id, action } = event.data as ChangeRefused
        // Every window hears it; one beside the main one only tells about the chat that is open there.
        const open = state.soloKey ?? (isPane ? null : state.activeKey)
        if (leads(state) || conversationKeyOfChat(state, chat_id) === open)
          get().showToast(
            action === 'edit'
              ? 'Your change was not sent. The others still see the old text.'
              : 'The message was not deleted for the others. They can still see it.',
            { tone: 'error' },
          )
        return
      }
      if (event.type === 'reaction.added') {
        const reaction = event.data as NewReaction
        const { message, name, timestamp } = reaction
        const chat = state.chats[message.chat_id]
        if (chat && state.prefs.notifyReactions && leads(state)) {
          // The rules for a message count for a reaction too, as if it was one.
          const as: Message = {
            ...message,
            kind: 'text',
            timestamp,
            sender: { id: '', name, is_me: false },
          }
          notify(as, chat, true, reaction)
        }
        return
      }
      if (event.type === 'message.upserted') {
        const { id, kind } = event.data as Message
        if (kind !== 'notice') queuedIds.add(id)
      }
      if (loadsInFlight > 0) duringLoad.push(event)
      enqueue(event)
      if (event.type === 'typing') {
        const { chat_id, typing, timeout_ms } = event.data as {
          chat_id: string
          typing: boolean
          timeout_ms?: number
        }
        if (typing) {
          // How long it counts without a repeat differs per network.
          const ttl = Math.max(timeout_ms ?? 0, TYPING_TTL_MS)
          setTimeout(() => {
            const entry = get().typing[chat_id]
            if (entry && Date.now() - entry.at >= ttl - 100) {
              set((s) =>
                applyEvent(s, { seq: 0, type: 'typing', data: { chat_id, typing: false } }),
              )
            }
          }, ttl)
        }
      }
    },
  }
}
