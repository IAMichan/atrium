import { beforeEach, expect, it, vi } from 'vitest'

const httpRequest = vi.hoisted(() => vi.fn())
vi.mock('./http', async (original) => ({ ...(await original<object>()), httpRequest }))

import { aiChat } from './ai'
import type { Secrets } from './secrets'

const ask = (soon: boolean): Promise<string> =>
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
