import { describe, expect, it } from 'vitest'
import { readFrame } from './useFrameHeight'

describe('what a frame with a mail tells', () => {
  it('hears how high it is, up to a limit', () => {
    expect(readFrame({ height: 420 })).toEqual({ height: 420 })
    expect(readFrame({ height: 1e9 })).toEqual({ height: 100_000 })
  })

  it('hears Escape', () => {
    expect(readFrame({ escape: true })).toEqual({ escape: true })
  })

  it('hears which link was clicked, when it is a page', () => {
    expect(readFrame({ link: 'https://a.example/' })).toEqual({ link: 'https://a.example/' })
    for (const link of ['javascript:alert(1)', 'http://a.example/', 'tel:1', 1])
      expect(readFrame({ link })).toEqual({})
  })

  it('hears nothing else', () => {
    for (const data of [null, undefined, 'Escape', { height: -1 }, { height: '9' }, { escape: 1 }])
      expect(readFrame(data)).toEqual({})
  })
})
