import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  web: false,
  cloud: false,
  completer: null as string | null,
  prefs: {} as Record<string, string>,
}))
const aiChat = vi.hoisted(() => vi.fn(async (_params: unknown) => 'mine'))
const cloudChat = vi.hoisted(() => vi.fn(async () => ({ text: 'cloud' })))
const webWindow = vi.hoisted(() =>
  vi.fn(async (_call: string, _data: unknown) => ({ text: 'computer' })),
)

vi.mock('@/lib/web', () => ({
  get isWebVersion() {
    return state.web
  },
}))
vi.mock('@/lib/cloudKeys', () => ({ inCloud: async () => state.cloud }))
vi.mock('@/lib/home', () => ({ useHome: { getState: () => ({ completer: state.completer }) } }))
vi.mock('@/api/session', () => ({ getClient: () => ({ aiChat: cloudChat, webWindow }) }))
vi.mock('@/lib/i18n', () => ({ td: (text: string) => text }))
vi.mock('@/store', () => ({ useStore: { getState: () => ({ prefs: state.prefs }) } }))

const { askAi, askToComplete } = await import('./ai')

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(state, { web: false, cloud: true, completer: null })
  state.prefs = {
    aiProvider: 'service',
    completeUrl: 'http://localhost:11434/v1',
    completeModel: 'me',
  }
  vi.stubGlobal('window', { atrium: { aiChat } })
})

describe('the model for the rest of a message', () => {
  it('only does that, on this computer', async () => {
    expect(await askToComplete('finish', 'draft')).toBe('mine')
    expect(aiChat).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'http://localhost:11434/v1', model: 'me', own: true }),
    )
    expect(await askAi('summarise', 'chat')).toBe('cloud')
  })

  it('is asked on the computer by a browser, also with a key in the cloud', async () => {
    Object.assign(state, { web: true, completer: 'desk' })
    expect(await askToComplete('finish', 'draft')).toBe('computer')
    expect(webWindow).toHaveBeenCalledWith('complete', { instruction: 'finish', text: 'draft' })
    expect(cloudChat).not.toHaveBeenCalled()
  })

  it('leaves it to the other AI help when there is none', async () => {
    state.prefs.completeModel = ''
    expect(await askToComplete('finish', 'draft')).toBe('cloud')
    Object.assign(state, { web: true })
    expect(await askToComplete('finish', 'draft')).toBe('cloud')
  })
})
