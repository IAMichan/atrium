import { beforeEach, expect, it, vi } from 'vitest'

const httpRequest = vi.hoisted(() => vi.fn())
vi.mock('./http', async (original) => ({ ...(await original<object>()), httpRequest }))

import { aiChat } from './ai'
import type { Secrets } from './secrets'

const ask = (soon: boolean): Promise<string | null> =>
  aiChat({} as Secrets, {
    baseUrl: 'http://localhost:11434/v1',
    model: 'mine',
    messages: [{ role: 'user', content: 'Hi' }],
    own: true,
    soon,
  })
const says = (content: unknown): void => {
  const body = Buffer.from(JSON.stringify({ choices: [{ message: { content } }] }))
  httpRequest.mockResolvedValue({ status: 200, headers: {}, body })
}

beforeEach(() => httpRequest.mockReset())

it('takes an empty answer to a suggestion as none, not as a failure', async () => {
  says('')
  await expect(ask(true)).resolves.toBe('')
  await expect(ask(false)).rejects.toThrow('cannot read')
})

it('still says when a suggestion has no answer in it at all', async () => {
  says(undefined)
  await expect(ask(true)).rejects.toThrow('cannot read')
})

it('has no suggestion when Ollama stopped a model that went in circles', async () => {
  const fails = (message: string): void => {
    const body = Buffer.from(JSON.stringify({ error: { message, type: 'api_error' } }))
    httpRequest.mockResolvedValue({ status: 500, headers: {}, body })
  }
  fails('prediction aborted, token repeat limit reached')
  await expect(ask(true)).resolves.toBe('')
  await expect(ask(false)).rejects.toThrow('has a problem')
  fails('model failed to load')
  await expect(ask(true)).rejects.toThrow('has a problem')
})

const sent = (): Record<string, unknown>[] =>
  httpRequest.mock.calls.map(([options]) => JSON.parse(String((options as { body: Buffer }).body)))
const write = (model: string, more: object = {}): Promise<string | null> =>
  aiChat({} as Secrets, {
    baseUrl: 'http://localhost:11434/v1',
    model,
    messages: [{ role: 'user', content: 'Hi' }],
    own: true,
    soon: true,
    lane: 'page',
    ...more,
  })

it('asks for the likeliest rest of a message, and only one word to get a model ready', async () => {
  says('Hi there')
  await write('mine')
  await write('mine', { warm: true })
  expect(sent()).toMatchObject([
    { temperature: 0, max_tokens: 600 },
    { temperature: 0, max_tokens: 1 },
  ])
})

it('tells a model that only thought out loud not to, and remembers that', async () => {
  const body = (message: object): object => ({
    status: 200,
    headers: {},
    body: Buffer.from(JSON.stringify({ choices: [{ message }] })),
  })
  httpRequest.mockResolvedValueOnce(body({ content: '', reasoning: 'Let me see' }))
  httpRequest.mockResolvedValue(body({ content: 'Hi there' }))
  await expect(write('thinker')).resolves.toBe('Hi there')
  await write('thinker')
  expect(sent().map((q) => q.reasoning_effort)).toEqual([undefined, 'none', 'none'])
})
