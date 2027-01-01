import { describe, expect, it, vi } from 'vitest'

// The real one needs a page.
vi.mock('@/store', () => ({ useStore: { getState: () => ({}) } }))
vi.mock('@/store/calendar', () => ({ useCalendar: { getState: () => ({}) } }))
const { mailOf } = await import('./WebMap')

describe('the switch for the mail of a computer in the map', () => {
  const at = (state: Parameters<typeof mailOf>[0], canHide = true) => {
    const take = vi.fn(() => Promise.resolve())
    const ask = vi.fn(() => Promise.resolve())
    return { take, stream: mailOf(state, { id: 'mac' }, { canHide, beside: true, take, ask }) }
  }

  it('turns each computer on and off, also while the mail of another one shows', () => {
    for (const [state, shows] of [
      ['with', 'on'],
      ['hidden', 'off'],
      ['other', 'off'],
    ] as const) {
      const { take, stream } = at(state)
      expect(stream.state, state).toBe(shows)
      void stream.onChange?.(true)
      void stream.onChange?.(false)
      expect(take.mock.calls, state).toEqual([['mac'], ['none']])
    }
  })

  it('has a button without mail in the Cloud, where one computer always shows', () => {
    expect(at('with', false).stream.onChange).toBeUndefined()
    const { take, stream } = at('other', false)
    expect(stream.onChange).toBeUndefined()
    void stream.act?.run()
    expect(take).toHaveBeenCalledWith('mac')
  })
})
