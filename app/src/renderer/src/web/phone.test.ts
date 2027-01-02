import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const call = vi.hoisted(() => vi.fn())
vi.mock('./account', () => ({ call }))
vi.mock('./session', () => ({ loadSession: () => ({ token: 'secret' }) }))
const { askPhone, followPhone, isPhoneApp, takePhoneShared } = await import('./phone')
const { makePhoneAddress, phoneAddress } = await import('./phonePush')

let answers: Record<string, (message: Record<string, unknown>) => unknown>
const postMessage = vi.fn((message: Record<string, unknown>) =>
  Promise.resolve(answers[String(message.ask)]?.(message) ?? null),
)

beforeEach(() => {
  answers = {}
  postMessage.mockClear()
  call.mockReset()
  vi.stubGlobal('window', {
    atriumPhone: { permission: 'granted' },
    webkit: { messageHandlers: { atrium: { postMessage } } },
  })
})
afterEach(() => vi.unstubAllGlobals())

it('is not the app in a browser', async () => {
  expect(isPhoneApp()).toBe(true)
  vi.stubGlobal('window', { webkit: { messageHandlers: {} } })
  expect(isPhoneApp()).toBe(false)
  await expect(askPhone('shown')).rejects.toThrow('not the app')
})

it('gives the server the name of the device, and Atrium only the name that the server made', async () => {
  answers['push-make'] = () => ({ token: 'abcd', test: false, p256dh: 'P', auth: 'A' })
  call.mockResolvedValue({ id: '0123' })
  const made = await makePhoneAddress('AQID')
  expect(call).toHaveBeenCalledWith('POST', '/v1/apple', {
    token: 'secret',
    body: { token: 'abcd', test: false },
  })
  expect(made.toJSON()).toEqual({ endpoint: 'apple:0123', keys: { p256dh: 'P', auth: 'A' } })
  expect([...new Uint8Array(made.options.applicationServerKey!)]).toEqual([1, 2, 3])
  expect(postMessage).toHaveBeenLastCalledWith({ ask: 'push-keep', endpoint: 'apple:0123' })
})

it('drops an address in the app, also when the server is not there', async () => {
  answers['push-get'] = () => ({ endpoint: 'apple:0123', key: 'AQID', p256dh: 'P', auth: 'A' })
  call.mockRejectedValue(new Error('offline'))
  await (await phoneAddress())?.unsubscribe()
  expect(postMessage).toHaveBeenLastCalledWith({ ask: 'push-drop' })
  expect(call).toHaveBeenCalledWith('DELETE', '/v1/apple/0123', { token: 'secret' })
})

it('takes a shared file in parts, once', async () => {
  const file = [1, 2, 3, 4, 5]
  answers['shared-get'] = () => ({
    text: 'Look',
    files: [{ name: 'a.bin', type: 'text/plain', size: file.length }],
  })
  answers['shared-read'] = ({ from }) =>
    btoa(String.fromCharCode(...file.slice(Number(from), Number(from) + 2)))
  const [got, again] = await Promise.all([takePhoneShared(), takePhoneShared()])
  expect(again).toBeNull()
  expect(got?.text).toBe('Look')
  expect([...new Uint8Array(await got!.files[0]!.arrayBuffer())]).toEqual(file)
  expect(postMessage).toHaveBeenLastCalledWith({ ask: 'shared-drop' })
})

it('takes back what the app may call', () => {
  const stop = followPhone({ inUse: () => true })
  followPhone({ shared: () => undefined })
  expect(window.atriumPhone?.page?.inUse?.()).toBe(true)
  stop()
  expect(Object.keys(window.atriumPhone?.page ?? {})).toEqual(['shared'])
})
