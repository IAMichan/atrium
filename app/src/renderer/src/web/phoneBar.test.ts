import { expect, it } from 'vitest'
import { isDark } from './phoneBar'

it('knows what is dark, and what shows the thing under it', () => {
  expect(isDark('rgb(255, 255, 255)')).toBe(false)
  expect(isDark('rgba(8, 9, 12, 0.92)')).toBe(true)
  expect(isDark('rgba(0, 0, 0, 0)')).toBeNull()
  expect(isDark('rgba(0, 0, 0, 0.3)')).toBeNull()
  expect(isDark('color(srgb 1 1 1)')).toBeNull()
})
