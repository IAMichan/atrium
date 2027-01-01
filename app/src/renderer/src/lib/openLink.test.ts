import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const at = vi.hoisted(() => ({ home: true, app: false }))
vi.mock('./web', () => ({ isWebVersion: true }))
vi.mock('@/web/installed', () => ({ isAppleTouch: () => true, isInstalled: () => at.home }))
vi.mock('@/web/phone', () => ({ isPhoneApp: () => at.app }))

import { browserUrl, chooseBrowser, openLink, type LinkBrowser } from './openLink'

const OWN = 'https://atrium.example'

describe('browserUrl', () => {
  it.each<[LinkBrowser, string]>([
    ['safari', 'x-safari-https://a.example/x?y=1#z'],
    ['chrome', 'googlechromes://a.example/x?y=1#z'],
    ['edge', 'microsoft-edge-https://a.example/x?y=1#z'],
    ['firefox', 'firefox://open-url?url=https%3A%2F%2Fa.example%2Fx%3Fy%3D1%23z'],
    ['brave', 'brave://open-url?url=https%3A%2F%2Fa.example%2Fx%3Fy%3D1%23z'],
  ])('hands a page to %s', (browser, address) =>
    expect(browserUrl('https://a.example/x?y=1#z', browser, OWN)).toBe(address),
  )
  it('hands a page without https to a browser that takes it', () => {
    expect(browserUrl('http://a.example/', 'chrome', OWN)).toBe('googlechrome://a.example/')
    expect(browserUrl('http://a.example/', 'edge', OWN)).toBe('microsoft-edge-http://a.example/')
    expect(browserUrl('http://a.example/', 'safari', OWN)).toBeNull()
  })
  it('knows no address for Atrium itself, or for a browser of a newer version', () => {
    expect(browserUrl('https://a.example/', 'atrium', OWN)).toBeNull()
    expect(browserUrl('https://a.example/', 'later' as LinkBrowser, OWN)).toBeNull()
  })
  it('leaves the rest as it is', () => {
    for (const href of [
      'mailto:a@a.example',
      'blob:https://atrium.example/1',
      `${OWN}/file`,
      'https://maps.apple.com/?q=Utrecht',
      'javascript:alert(1)',
      'nothing',
    ])
      expect(browserUrl(href, 'chrome', OWN), href).toBeNull()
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
    chooseBrowser('atrium')
    open.mockReset()
    vi.unstubAllGlobals()
  })

  it('goes to Safari once that is chosen', () => {
    chooseBrowser('safari')
    openLink('https://a.example/')
    expect(page.href).toBe('x-safari-https://a.example/')
    expect(open).not.toHaveBeenCalled()
  })
  it('hands a mail address to its app without a window, which would stay empty', () => {
    openLink('mailto:a@a.example')
    expect(page.href).toBe('mailto:a@a.example')
    expect(open).not.toHaveBeenCalled()
    at.home = false
    openLink('mailto:a@a.example')
    expect(open).toHaveBeenCalledOnce()
  })
  it('opens as always when it is not chosen, or not on the home screen', () => {
    openLink('https://a.example/')
    chooseBrowser('safari')
    at.home = false
    openLink('https://a.example/')
    expect(open).toHaveBeenCalledTimes(2)
    expect(page.href).toBe(OWN)
  })
  it('leaves it to the app for iPhone and iPad', () => {
    chooseBrowser('safari')
    at.app = true
    openLink('https://a.example/')
    expect(open).toHaveBeenCalledOnce()
    expect(page.href).toBe(OWN)
  })
})
