import { describe, expect, it } from 'vitest'
import { isCloudName, placeInText, placeTitle, withPlaces } from './places'

describe('the name of a place', () => {
  it('calls the Cloud the same everywhere', () => {
    const name = 'Atrium in the cloud' // sync.CloudName in core/internal/sync/cloud.go
    expect(isCloudName(name)).toBe(true)
    expect(placeTitle(name)).toBe('Cloud')
    expect(placeInText(name)).toBe('the Cloud')
    expect(withPlaces(`This account works in “${name}” now. `)).toBe(
      'This account works in “Cloud” now. ',
    )
  })

  it('leaves the name of a computer', () => {
    expect(isCloudName('ASUS')).toBe(false)
    expect(placeTitle('ASUS')).toBe('ASUS')
    expect(placeInText('ASUS')).toBe('ASUS')
  })
})
