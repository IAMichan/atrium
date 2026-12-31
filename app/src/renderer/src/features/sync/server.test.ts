import { describe, expect, it } from 'vitest'
import { currentServer, DEFAULT_SYNC_SERVER, serverName } from './server'

describe('the address of the sync server', () => {
  it('shows the new address for an account from before', () => {
    expect(currentServer('https://atrium-sync.infaris.app')).toBe(DEFAULT_SYNC_SERVER)
    expect(serverName('https://atrium-sync.infaris.app')).toBe('atrium.infaris.app')
  })
  it('leaves a server of your own alone', () => {
    expect(currentServer('https://sync.example.org')).toBe('https://sync.example.org')
    expect(serverName('https://sync.example.org')).toBe('sync.example.org')
  })
})
