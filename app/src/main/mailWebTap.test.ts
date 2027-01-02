import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { TAKE_LISTS, TAKE_PHOTOS, TAP, waitList, waitTalk } from './mailWebTap'
import { parsePhotos, parseTalk } from './util/mailWebData'

const PICTURE = 'x'.repeat(200)

function page(answers: Record<string, () => Response>) {
  const fetch = vi.fn(async (asked: string | { url: string }) => {
    const url = typeof asked === 'string' ? asked : asked.url
    return (answers[url] ?? (() => new Response('', { status: 500 })))()
  })
  class MessageEvent {
    get data(): unknown {
      return null
    }
  }
  const location = { href: 'https://outlook.cloud.microsoft/mail/' }
  const window: Record<string, unknown> = { fetch }
  const context = {
    window,
    MessageEvent,
    URL,
    btoa,
    location,
    Uint8Array,
    setTimeout,
    clearTimeout,
  }
  runInNewContext(TAP, context)
  return {
    fetch,
    context,
    MessageEvent,
    ask: window.fetch as typeof fetch,
    take: () => parsePhotos(runInNewContext(TAKE_PHOTOS, context)),
  }
}

describe('photos that Outlook loads', () => {
  const image = '/imageB2/v1.0/users/Noor%40org.example/image/resize(width=120,height=120)'
  const people =
    '/PeopleGraphVx/v1.0/people/SMTP:tim@org.example/fetchResizedPhoto(height=120)/$value'
  const none = '/imageB2/v1.0/users/none@org.example/image/resize(width=120,height=120)'

  it('sees them, and leaves the answer for the page', async () => {
    const { ask, fetch, take } = page({
      [image]: () => new Response(PICTURE),
      [`https://outlook.office.com${people}`]: () => new Response(PICTURE),
      [none]: () => new Response('', { status: 404 }),
    })
    expect(await (await ask(image)).text()).toBe(PICTURE)
    await ask({ url: `https://outlook.office.com${people}` })
    await ask(none)
    let seen: ReturnType<typeof take> = []
    await vi.waitFor(() => expect((seen = [...seen, ...take()])).toHaveLength(3))
    expect(new Map(seen.map((p) => [p.email, p.data]))).toEqual(
      new Map([
        ['noor@org.example', btoa(PICTURE)],
        ['tim@org.example', btoa(PICTURE)],
        ['none@org.example', ''],
      ]),
    )
    expect(take()).toEqual([])
    // It asked for nothing itself.
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('takes nothing else, and no answer that says nothing', async () => {
    const mail = '/owa/service.svc?action=GetItem&email=noor@org.example'
    const { ask, take } = page({
      [mail]: () => new Response(PICTURE),
      [image]: () => new Response('tiny'),
    })
    await ask(mail)
    await ask(image)
    await ask(none) // 500
    await new Promise((r) => setTimeout(r, 20))
    expect(take()).toEqual([])
  })
})

it('believes no photo that makes no sense', () => {
  const data = btoa(PICTURE)
  expect(
    parsePhotos([
      { email: 'Noor@org.example', data },
      { email: 'noor', data },
      { email: 'tim@org.example', data: '"><script>' },
      { email: 'tim@org.example', data: 'A'.repeat(300_000) },
      null,
    ]),
  ).toEqual([{ email: 'noor@org.example', data }])
  expect(parsePhotos('x')).toEqual([])
})

describe('waiters for worker list and conversation packets', () => {
  it('resolves waitList and waitTalk immediately when worker messages arrive', async () => {
    let nextPayload: unknown = null
    class WorkerEvent {
      get data(): unknown {
        return nextPayload
      }
    }
    const win: Record<string, unknown> = { fetch: vi.fn() }
    const ctx = {
      window: win,
      MessageEvent: WorkerEvent,
      URL,
      btoa,
      location: { href: 'https://outlook.cloud.microsoft/mail/' },
      Uint8Array,
      setTimeout,
      clearTimeout,
    }
    runInNewContext(TAP, ctx)
    const push = (data: unknown) => {
      nextPayload = { argumentList: [{ value: { data } }] }
      void new WorkerEvent().data
    }

    const listPromise = runInNewContext(waitList(1000), ctx) as Promise<boolean>
    const talkPromise = runInNewContext(waitTalk('conv-1', 0, 1000), ctx) as Promise<unknown>

    push({
      conversationRows: {
        folderId: 'f1',
        indexedOffset: 1,
        totalConversationRowsInView: 1,
        edges: [
          {
            node: {
              ConversationId: { Id: 'conv-1' },
              UniqueSenders: ['Ann'],
              LastSender: { Mailbox: { Name: 'Ann', EmailAddress: 'ann@example.com' } },
              ConversationTopic: 'Hi',
              Preview: 'Hello',
              LastDeliveryTime: '2026-12-22T10:00:00Z',
              UnreadCount: 1,
            },
          },
        ],
      },
    })
    expect(await listPromise).toBe(true)
    expect((runInNewContext(TAKE_LISTS, ctx) as unknown[]).length).toBe(1)

    push({
      conversation: {
        conversationNodes: {
          edges: [
            {
              node: {
                Items: [
                  {
                    ItemId: { Id: 'm1' },
                    ConversationId: { Id: 'conv-1' },
                    From: { Mailbox: { Name: 'Ann', EmailAddress: 'ann@example.com' } },
                    DateTimeReceived: '2026-12-22T10:00:00Z',
                    Subject: 'Hi',
                    Preview: 'Hello',
                    UniqueBody: { Value: '<p>Hello</p>' },
                  },
                ],
              },
            },
          ],
        },
      },
    })
    const talk = parseTalk(await talkPromise)
    expect(talk?.parts[0]?.id).toBe('m1')
    expect(await (runInNewContext(waitList(20), ctx) as Promise<boolean>)).toBe(false)
    expect(await (runInNewContext(waitTalk('missing', 0, 20), ctx) as Promise<unknown>)).toBeNull()
  })
})
