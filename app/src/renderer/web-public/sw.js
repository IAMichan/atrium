// The service worker of Atrium in the browser. Photos, videos and files are on the person's own
// computer. Only the page has the keys to get them, so this passes each request on to the page
// (src/web/media.ts) and streams back what it answers. Those are never kept.
//
// The page itself and its scripts are kept, so that Atrium opens without waiting for the network.
// They are the same for everybody and have nothing of a person in them. Behind an open page this
// fetches the newest version (`refresh`), which the next visit then starts with.
//
// It also shows the notifications that the person turned on for this browser. They come from their
// own Atrium (core/internal/push), sealed for this browser: the push service cannot read them.

const BASE = '/~computer'
/** Files of chats, and those in a mail. */
const FILE = /^\/~computer\/v1\/(media\/|mail\/messages\/[^/]+\/files\/)/
/** Players ask for "everything from here"; they get this much and come back for more. */
const PIECE = 2 << 20
/** The page and its files. src/lib/webUpdate.ts knows this name too. */
const APP = 'atrium-app'
const AT_ONCE = 6
/** What was shared to Atrium, until the page takes it (src/web/shared.ts). */
const SHARED = 'atrium-shared'
/** What is unread, as the page left it (src/web/unread.ts). */
const UNREAD = 'atrium-unread'
/** The notification that was pressed last, until the page takes it (src/web/push.ts). */
const PRESSED = 'atrium-pressed'

self.addEventListener('install', (event) => {
  void self.skipWaiting()
  // The page itself does not wait for this worker to start. Only some browsers can do this; in
  // the others `kept` below does the same. Safari 27 goes past the page in the cache this way, so
  // that Atrium does not open offline.
  const page = navigator.userAgent.includes('Chrome/') ? { cacheName: APP } : 'fetch-event'
  event
    .addRoutes?.([
      { condition: { urlPattern: '/share', requestMethod: 'POST' }, source: 'fetch-event' },
      { condition: { requestMode: 'navigate', urlPattern: '/' }, source: page },
      { condition: { urlPattern: '/assets/*' }, source: { cacheName: APP } },
      { condition: { requestMode: 'navigate' }, source: 'network' },
    ])
    .catch(() => undefined)
})
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('message', (event) => {
  if (event.data?.type === 'claim') event.waitUntil(self.clients.claim())
  if (event.data?.type === 'refresh')
    event.waitUntil(
      refresh([String(event.data.language), event.data.keyboard === true && 'keyboard']).catch(
        () => undefined,
      ),
    )
})

let refreshing = Promise.resolve()

/**
 * One at a time, also with more tabs. When it fails, what was kept stays as it was. `parts` are the
 * lists of files that this person needs besides the ones for everybody.
 */
function refresh(parts) {
  const next = refreshing.then(() => keepNewest(parts))
  refreshing = next.catch(() => undefined)
  return next
}

async function keepNewest(parts) {
  const page = await fetch('/', { cache: 'no-cache' })
  if (!page.ok || page.redirected) return
  const list = listIn(await page.clone().text())
  if (!list) return
  const cache = await caches.open(APP)
  const manifest = await (await cache.match(list).then((r) => r ?? add(cache, list))).json()
  const have = new Set((await cache.keys()).map((r) => new URL(r.url).pathname))
  const fetchMissing = async (files) => {
    const missing = files.filter((file) => !have.has(file))
    const work = async () => {
      for (let file = missing.shift(); file; file = missing.shift()) {
        await add(cache, file)
        have.add(file)
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
  }

  // Cache only the critical startup files first so `/` is ready from cache within ~1s even on short visits.
  const critical = Array.isArray(manifest.critical)
    ? [list, ...manifest.critical.map((f) => `/${f}`)]
    : null
  const wanted = [
    list,
    ...['critical', 'all', ...parts].flatMap((part) => manifest[part] ?? []).map((f) => `/${f}`),
  ]

  // A page that is open now still needs the files of its own version.
  const before = await cache.match('/')
  const old = before && listIn(await before.text())

  if (critical) {
    await fetchMissing(critical)
    // Make `/` instant on the next visit before downloading the 100+ lazy chunks in the background.
    await cache.put('/', page.clone())
  }
  await fetchMissing(wanted)

  const keep = new Set(['/', ...wanted, ...(old ? await filesIn(cache, old, parts) : [])])
  // Last, so that the page is never there without its files.
  if (!critical) await cache.put('/', page)
  for (const file of have) if (!keep.has(file)) await cache.delete(file)
}

/** The address of the list of files that the build made (vite.browser.config.mts). */
const listIn = (html) =>
  /<meta name="atrium-files" content="(\/assets\/files-\w+\.json)"/.exec(html)?.[1]

async function filesIn(cache, list, parts) {
  const files = await (await cache.match(list).then((r) => r ?? add(cache, list))).json()
  return [
    list,
    ...['critical', 'all', ...parts].flatMap((part) => files[part] ?? []).map((f) => `/${f}`),
  ]
}

async function add(cache, file) {
  const response = await fetch(file)
  if (!response.ok) throw new Error(`${file} is not there`)
  await cache.put(file, response.clone())
  return response
}

/** What was kept, or else the network. */
async function kept(request) {
  const found = await caches
    // Another window or a pane is the same page, with what it shows in its address.
    .match(request, { cacheName: APP, ignoreVary: true, ignoreSearch: request.mode === 'navigate' })
    .catch(() => undefined)
  return found ?? fetch(request)
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== location.origin) return
  const { method, mode } = event.request
  if (method === 'POST' && url.pathname === '/share')
    return event.respondWith(shared(event.request))
  const app = url.pathname.startsWith('/assets/') || (mode === 'navigate' && url.pathname === '/')
  if (app && method === 'GET') return event.respondWith(kept(event.request))
  if (!FILE.test(url.pathname)) return
  event.respondWith(method === 'GET' ? media(event, url) : new Response(null, { status: 405 }))
})

/**
 * The share menu of the phone or computer sends a form here (share_target in the manifest). It
 * stays in this browser: the page asks for a chat and only then does it go anywhere.
 */
async function shared(request) {
  try {
    const form = await request.formData()
    await caches.delete(SHARED)
    const cache = await caches.open(SHARED)
    const at = String(Date.now())
    const files = form.getAll('files').filter((f) => typeof f !== 'string')
    for (const [i, file] of files.entries()) {
      const headers = {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Name': encodeURIComponent(file.name),
        'X-At': at,
      }
      await cache.put(`/share/${i}`, new Response(file, { headers }))
    }
    const text = ['title', 'text', 'url'].map((k) => form.get(k)).filter(Boolean)
    if (text.length)
      await cache.put('/share/text', new Response(text.join('\n'), { headers: { 'X-At': at } }))
  } catch {
    // No room, or not a form. Atrium opens all the same.
  }
  return Response.redirect('/', 303)
}

self.addEventListener('push', (event) => event.waitUntil(notify(event)))

/** The last one of each tag. */
const latest = new Map()
/** Reads that can overtake a message in transit or while it is getting its photo. */
const readBatches = new Set()
let order = 0

async function notify(event) {
  let note = {}
  try {
    note = event.data?.json() ?? {}
  } catch {
    // Something else than Atrium sent it. A browser wants to see a notification all the same.
  }
  if (note.read === true && note.ring === true) return stopRinging(String(note.chat))
  const counted = count(note)
  if (note.read === true) await tidy(String(note.chat || note.mail), note.batch)
  // Safari and Firefox get recent reads with a regular notification, even with no open page.
  else if (Array.isArray(note.cleared))
    await Promise.all([clearBatches(note.cleared).catch(() => undefined), show(note)])
  else await show(note)
  await counted
}

let counting = Promise.resolve()

/** Keeps the number on the icon right while no page does. One at a time: each goes on from the last. */
function count(note) {
  counting = counting.then(() => recount(note)).catch(() => undefined)
  return counting
}

async function recount({ chat, message, loose, read, batch, cleared }) {
  if (!self.navigator.setAppBadge) return
  const kept = await caches.match('/unread', { cacheName: UNREAD })
  // A page that is awake hears of the same message, and counts by itself.
  if (!kept || (await pageCounts())) return
  const { by, quiet, batches = {} } = await kept.json()
  const drop = (id) => {
    delete by[id]
    delete batches[id]
  }
  const gone = new Set(Array.isArray(cleared) ? cleared : [])
  for (const [id, of] of Object.entries(batches)) if (gone.has(of)) drop(id)
  if (read === true) {
    // What came in after it was read has a later batch.
    if (!(batches[chat] > batch)) drop(chat)
  } else if (chat && message && loose !== true && !quiet.includes(chat)) {
    by[chat] = (by[chat] ?? 0) + 1
    if (batch) batches[chat] = batch
  }
  const cache = await caches.open(UNREAD)
  await cache.put('/unread', new Response(JSON.stringify({ by, quiet, batches })))
  await self.navigator.setAppBadge(Object.values(by).reduce((sum, n) => sum + n, 0))
}

async function pageCounts() {
  const pages = (await self.clients.matchAll({ type: 'window' })).filter(mainWindow)
  return (await Promise.all(pages.map((c) => ask(c, 'counts', false)))).includes(true)
}

async function clearBatches(batches) {
  const cleared = new Set(batches)
  for (const old of await self.registration.getNotifications()) {
    if (old.data?.batch && cleared.has(old.data.batch)) old.close()
  }
}

async function show(note) {
  // Whoever is busy in Atrium sees the message there. Safari requires a visible notification.
  const safari = /^((?!chrome|android|firefox).)*safari/i.test(self.navigator.userAgent)
  if (!safari && (await busy())) return
  const chat = typeof note.chat === 'string' ? note.chat : ''
  const mail = typeof note.mail === 'string' ? note.mail : ''
  const calendar = typeof note.event === 'string' ? note.event : ''
  const join = /^https:\/\//.test(note.join ?? '') ? note.join : ''
  // With a passcode on Atrium in this browser it says that there is something, not from whom.
  const quiet = await caches
    .match('/lock', { cacheName: 'atrium-lock' })
    .then((r) => r?.text())
    .catch(() => undefined)
  // Each message has its own (src/shared/noticeTag.ts). An older Atrium names none: one for each chat.
  const tag =
    (chat && note.message ? `${chat}#${note.message}` : chat) || mail || calendar || 'atrium'
  const mine = (order += 1)
  latest.set(tag, mine)
  // Safari puts it next to the one before.
  if (safari) for (const old of await self.registration.getNotifications({ tag })) old.close()
  const [icon, image] = quiet
    ? []
    : await Promise.all([
        iconOf(note).catch(() => undefined),
        photoOf(note.photo).catch(() => undefined),
      ])
  // A newer one did not have to wait for a photo, or the chat was read in the meantime.
  if (!safari && (latest.get(tag) !== mine || readBatches.has(note.batch))) return
  await self.registration.showNotification(quiet ? 'Atrium' : String(note.title || 'Atrium'), {
    body: quiet || String(note.body || 'New message'),
    // A newer one with this tag takes the place of the one before, and does make a sound.
    tag,
    ...(icon && { icon }),
    ...(image && { image }),
    renotify: true,
    // A call stays until it is answered or over (stopRinging), and feels like one.
    ...(note.ring === true && { requireInteraction: true, vibrate: RING }),
    // A button to join the meeting, where the browser has buttons. Safari has none.
    ...(join &&
      !quiet && { actions: [{ action: 'join', title: String(note.join_word || 'Join') }] }),
    // With the ids the page can see later whether that mail was read (src/lib/mailNotices.ts).
    data: {
      chat,
      mail,
      loose: note.loose === true,
      ...(note.ring === true && { ring: true }),
      ...(note.batch && { batch: note.batch }),
      ...(calendar && { event: calendar }),
      ...(join && !quiet && { join }),
      ...(Array.isArray(note.ids) && { ids: note.ids }),
    },
  })
}

/** How a phone shakes for a call, in ms: on, off, on. */
const RING = [800, 400, 800, 400, 800]

/** A call was answered or given up. That it was missed has the same tag, and stays. */
async function stopRinging(chat) {
  const now = (order += 1)
  // Just after this push was handled, see tidy.
  setTimeout(async () => {
    if (latest.get(chat) > now) return
    for (const one of await self.registration.getNotifications({ tag: chat }))
      if (one.data?.ring) one.close()
  }, 1000)
}

/** How long a page has to answer. One that sleeps does not. */
const ANSWER_MS = 700

async function busy() {
  const windows = await self.clients.matchAll({ type: 'window' })
  // A locked phone can leave a sleeping page behind. Only ask it about a visible window,
  // including a separate chat that reports its activity to the main page.
  const visible = windows.filter((c) => c.visibilityState !== 'hidden')
  const asked = visible.every(mainWindow) ? visible : windows.filter(mainWindow)
  return (await Promise.all(asked.map(inUse))).includes(true)
}

/** Whether somebody is busy in Atrium, by what its page says (src/lib/front.ts). */
const inUse = (client) =>
  ask(client, 'in-use', client.focused && client.visibilityState === 'visible')

/** Asks a page something that it answers with yes or no. `otherwise` is for one that says nothing. */
function ask(client, type, otherwise) {
  const { port1: port, port2 } = new MessageChannel()
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(otherwise), ANSWER_MS)
    port.onmessage = ({ data }) => {
      clearTimeout(timer)
      resolve(data === true)
    }
    client.postMessage({ type }, [port2])
  }).finally(() => port.close())
}

/**
 * The chat or mail was read on another screen. Its notifications go a moment after this push was handled:
 * Chrome looks then whether there is one, and may otherwise put up one of its own. What comes in that
 * moment is new, and stays.
 */
async function tidy(of, batch) {
  const under = (tag) => tag === of || tag.startsWith(`${of}#`)
  const now = (order += 1)
  if (batch) {
    readBatches.add(batch)
    if (readBatches.size > 64) readBatches.delete(readBatches.values().next().value)
  } else {
    // Mail and older Atriums only have a tag.
    for (const tag of latest.keys()) if (under(tag)) latest.set(tag, now)
  }
  const shown = (await self.registration.getNotifications()).filter(
    (one) =>
      under(one.tag) && !one.data?.loose && (!batch || !one.data?.batch || one.data.batch <= batch),
  )
  setTimeout(() => {
    for (const one of shown) if (!(latest.get(one.tag) > now)) one.close()
  }, 1000)
}

const ICON = 128
const LOGO = 54

/**
 * The photo that came along, with the logo of the network on its corner, or only that logo. The page
 * keeps the logos (src/lib/noticeIcon.ts, which draws the same for the desktop app).
 */
async function iconOf({ icon, network }) {
  const kept = await caches.match(`/logo/${encodeURIComponent(String(network))}`, {
    cacheName: 'atrium-logos-1',
  })
  const logo = kept && (await kept.blob())
  const data = /^data:image\/jpeg;base64,([\w+/=]+)$/.exec(icon ?? '')?.[1]
  if (!data) return logo && address(logo)
  const face = await createImageBitmap(new Blob([bytesOf(data)], { type: 'image/jpeg' }))
  const canvas = new OffscreenCanvas(ICON, ICON)
  const ctx = canvas.getContext('2d')
  ctx.save()
  ctx.beginPath()
  ctx.arc(ICON / 2, ICON / 2, ICON / 2, 0, Math.PI * 2)
  ctx.clip()
  ctx.drawImage(face, 0, 0, ICON, ICON)
  ctx.restore()
  if (logo) {
    const at = ICON - LOGO
    ctx.globalCompositeOperation = 'destination-out'
    ctx.beginPath()
    ctx.roundRect(at - 5, at - 5, LOGO + 10, LOGO + 10, LOGO * 0.34)
    ctx.fill()
    ctx.globalCompositeOperation = 'source-over'
    ctx.drawImage(await createImageBitmap(logo), at, at, LOGO, LOGO)
  }
  return address(await canvas.convertToBlob())
}

/** How long a notification waits for the photo that somebody sent. */
const PHOTO_MS = 500
const WIDE = [1440, 720]

/**
 * The photo that somebody sent. It is too large for a push message, so the person's own Atrium left it
 * on the server, sealed with a key that only came along here: "name.key" (core/internal/push). It is
 * drawn whole, with its own colours beside it, as src/lib/noticeIcon.ts does for the desktop app.
 */
async function photoOf(photo) {
  const [, name, key] = /^([\w-]+)\.([\w-]{43})$/.exec(photo ?? '') ?? []
  if (!name) return undefined
  const response = await fetch(`/v1/pictures/${name}`, { signal: AbortSignal.timeout(PHOTO_MS) })
  if (!response.ok) return undefined
  const sealed = bytesOf((await response.json()).data)
  const raw = bytesOf(key.replace(/-/g, '+').replace(/_/g, '/'))
  const opener = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
  const how = { name: 'AES-GCM', iv: sealed.subarray(0, 12) }
  const jpeg = await crypto.subtle.decrypt(how, opener, sealed.subarray(12))
  const image = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }))
  const [w, h] = WIDE
  const tiny = new OffscreenCanvas(16, 8)
  tiny.getContext('2d').drawImage(image, 0, 0, 16, 8)
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(tiny, 0, 0, w, h)
  const scale = Math.min(w / image.width, h / image.height)
  const [iw, ih] = [image.width * scale, image.height * scale]
  ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih)
  return address(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }))
}

const bytesOf = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

const address = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data ?? {}
  event.waitUntil(
    event.action === 'join' && data.join ? self.clients.openWindow(data.join) : openNote(data),
  )
})

/**
 * An iPhone can wake a page without giving it the message, or start Atrium at its first page whatever
 * the address says. So what was pressed is also here, and the page looks when it shows.
 */
async function leavePressed(pressed) {
  const cache = await caches.open(PRESSED)
  await cache.put('/pressed', new Response(JSON.stringify(pressed)))
}

/** Without the windows and panes beside a tab (src/web/ownWindow.ts, src/lib/page.ts). */
const mainWindow = (c) => !['chat', 'beside'].some((name) => new URL(c.url).searchParams.has(name))

async function openNote({ chat, mail, event }) {
  const at = Date.now()
  // Nobody waits for it: a browser only lets a worker open a window right after the press.
  const left = leavePressed({ at, chat, mail, event }).catch(() => undefined)
  const window = await openPage({ at, chat, mail, event })
  await left
  return window
}

async function openPage({ at, chat, mail, event }) {
  const client = (await self.clients.matchAll({ type: 'window' })).find(mainWindow)
  if (!client) {
    const page = mail || event
    const place = page
      ? `/#open=${encodeURIComponent(page)}`
      : chat && `/#chat=${encodeURIComponent(chat)}`
    return self.clients.openWindow(place || '/')
  }
  if (event) client.postMessage({ type: 'open-event', event, at })
  else client.postMessage(mail ? { type: 'open-mail', mail, at } : { type: 'open-chat', chat, at })
  return client.focus()
}

function piece(range) {
  const m = /^bytes=(\d+)-(\d*)$/.exec(range ?? '')
  if (!m) return range
  const from = Number(m[1])
  const to = m[2] ? Math.min(Number(m[2]), from + PIECE - 1) : from + PIECE - 1
  return `bytes=${from}-${to}`
}

async function page(event) {
  const asking = event.clientId && (await self.clients.get(event.clientId))
  return asking || (await self.clients.matchAll({ type: 'window' }))[0]
}

async function media(event, url) {
  const client = await page(event)
  if (!client) return new Response(null, { status: 404 })
  const { port1: port, port2 } = new MessageChannel()
  return new Promise((resolve) => {
    let body = null
    let answered = false
    const fail = () => {
      if (answered) body?.error(new Error('The computer is gone'))
      else resolve(new Response(null, { status: 504 }))
      answered = true
      port.close()
    }
    // A page that is closing does not answer any more.
    const timer = setTimeout(fail, 60_000)
    port.onmessage = ({ data: m }) => {
      if (m.status) {
        clearTimeout(timer)
        answered = true
        const headers = new Headers(m.headers)
        // These files come from strangers: whatever they are, they may not run here.
        headers.set('Content-Security-Policy', "default-src 'none'; sandbox")
        headers.set('X-Content-Type-Options', 'nosniff')
        headers.set('Cache-Control', 'no-store')
        const stream = new ReadableStream({
          start: (c) => void (body = c),
          cancel: () => port.postMessage('stop'),
        })
        const empty = m.status === 204 || m.status === 304
        resolve(new Response(empty ? null : stream, { status: m.status, headers }))
      } else if (m.data) body?.enqueue(m.data)
      else if (m.end) {
        body?.close()
        port.close()
      } else if (m.failed) {
        clearTimeout(timer)
        fail()
      }
    }
    client.postMessage(
      {
        type: 'media',
        path: url.pathname.slice(BASE.length) + url.search,
        range: piece(event.request.headers.get('Range')),
      },
      [port2],
    )
  })
}
