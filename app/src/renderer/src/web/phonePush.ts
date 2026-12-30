import { call } from './account'
import { askPhone, type PhoneAddress } from './phone'
import { loadSession } from './session'

export const NOT_ALLOWED = 'The browser does not allow notifications for Atrium'

/** What web/push.ts uses of an address, of a browser or of the app. */
export interface PushAddress {
  endpoint: string
  options: { applicationServerKey: ArrayBuffer | null }
  toJSON: () => PushSubscriptionJSON
  unsubscribe: () => Promise<unknown>
}

const bytesOf = (base64url: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

const addressOf = ({ endpoint, key, p256dh, auth }: PhoneAddress): PushAddress => ({
  endpoint,
  options: { applicationServerKey: bytesOf(key).buffer },
  toJSON: () => ({ endpoint, keys: { p256dh, auth } }),
  unsubscribe: async () => {
    const token = loadSession()?.token
    await askPhone('push-drop')
    if (token)
      await call('DELETE', `/v1/apple/${endpoint.slice('apple:'.length)}`, { token }).catch(
        () => undefined, // it also ends with the sign-in
      )
  },
})

export async function phoneAddress(): Promise<PushAddress | null> {
  const known = await askPhone('push-get')
  return known && addressOf(known)
}

/**
 * Makes one. The app has keys that only it knows. The server gets what Apple calls this device, because
 * only that server may send to the app, and gives a name for it that the person's own Atrium can use.
 */
export async function makePhoneAddress(key: string): Promise<PushAddress> {
  const token = loadSession()?.token
  if (!token) throw new Error('Sign in again first')
  const made = await askPhone('push-make', { key }).catch((e: unknown) => {
    if (window.atriumPhone?.permission === 'denied') throw new Error(NOT_ALLOWED)
    throw e
  })
  const { token: device, test, p256dh, auth } = made
  const body = { token: device, test }
  const { id } = await call<{ id: string }>('POST', '/v1/apple', { token, body })
  const endpoint = `apple:${id}`
  await askPhone('push-keep', { endpoint })
  return addressOf({ endpoint, key, p256dh, auth })
}
