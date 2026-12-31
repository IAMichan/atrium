import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const at = vi.hoisted(() => ({ home: true, app: false }))
vi.mock('./web', () => ({ isWebVersion: true }))
vi.mock('@/web/installed', () => ({ isAppleTouch: () => true, isInstalled: () => at.home }))
vi.mock('@/web/phone', () => ({ isPhoneApp: () => at.app }))

import { openInSafari, openLink, safariUrl } from './openLink'

const OWN = 'https://atrium.example'

describe('safariUrl', () => {
  it('hands a page to Safari', () =>
    expect(safariUrl('https://a.example/x?y=1#z', OWN)).toBe('x-safari-https://a.example/x?y=1#z'))
  it('leaves the rest as it is', () => {
    for (const href of [
      'http://a.example/',
      'mailto:a@a.example',
      'blob:https://atrium.example/1',
      `${OWN}/file`,
      'https://maps.apple.com/?q=Utrecht',
      'javascript:alert(1)',
      'nothing',
    ])
      expect(safariUrl(href, OWN), href).toBeNull()
  })
})

describe('openLink', () => {
  const open = vi.fn()
  const page = { origin: OWN, href: OWN }
  beforeEach(() => {
    page.href = OWN
    at.home = true
    at.app = false
    vi.stubGlobal('location', page)
    vi.stubGlobal('window', { open })
  })
  afterEach(() => {
    openInSafari(false)
    open.mockReset()
    vi.unstubAllGlobals()
  })

  it('goes to Safari once that is chosen', () => {
    openInSafari(true)
    openLink('https://a.example/')
    expect(page.href).toBe('x-safari-https://a.example/')
    expect(open).not.toHaveBeenCalled()
  })
  it('opens as always when it is not chosen, or not on the home screen', () => {
    openLink('https://a.example/')
    openInSafari(true)
    at.home = false
    openLink('https://a.example/')
    expect(open).toHaveBeenCalledTimes(2)
    expect(page.href).toBe(OWN)
  })
  it('leaves it to the app for iPhone and iPad', () => {
    openInSafari(true)
    at.app = true
    openLink('https://a.example/')
    expect(open).toHaveBeenCalledOnce()
    expect(page.href).toBe(OWN)
  })
})
