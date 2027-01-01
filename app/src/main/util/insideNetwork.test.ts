import { describe, expect, it } from 'vitest'
import { isInsideAddress, leadsInside, type Names } from './insideNetwork'

const names = (found: string[], proxy = 'DIRECT'): Names & { asked: string[] } => {
  const asked: string[] = []
  return {
    asked,
    proxy: () => Promise.resolve(proxy),
    addresses: (host) => {
      asked.push(host)
      return found.length ? Promise.resolve(found) : Promise.reject(new Error('no such name'))
    },
  }
}
const PUBLIC = ['93.184.215.14', '2606:4700:4700::1111']

describe('isInsideAddress', () => {
  it('knows this computer and its network', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.17.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.100.100.200',
      '0.0.0.0',
      '255.255.255.255',
      '224.0.0.1',
      '::',
      '::1',
      '::127.0.0.1',
      '::ffff:10.0.0.1',
      '::ffff:7f00:1',
      'fe80::1%eth0',
      'fd00:ec2::254',
      'fec0::1',
      '64:ff9b::a9fe:a9fe',
      '2002:7f00:1::',
      'nonsense',
      '',
    ])
      // prettier-ignore
      expect(isInsideAddress(ip), ip).toBe(true)
  })
  it('lets the internet through', () => {
    for (const ip of [
      ...PUBLIC,
      '172.32.0.1',
      '::ffff:1.1.1.1',
      '::ffff:101:101',
      '64:ff9b::101:101',
    ])
      expect(isInsideAddress(ip), ip).toBe(false)
  })
})

describe('leadsInside', () => {
  it('reads an address however it is written', async () => {
    for (const at of [
      'http://127.1/',
      'http://0x7f000001/',
      'http://2130706433/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
    ])
      expect(await leadsInside(at, names(PUBLIC)), at).toBe(true)
    expect(await leadsInside('https://1.1.1.1/a.png', names([]))).toBe(false)
  })
  it('refuses names that are only of the network here', async () => {
    for (const at of [
      'http://router/',
      'http://nas.local/x',
      'http://localhost:8080/',
      'http://a.localhost./',
    ])
      expect(await leadsInside(at, names(PUBLIC)), at).toBe(true)
  })
  it('looks at where a name leads, and refuses it when one address is inside', async () => {
    expect(await leadsInside('https://pictures.example/a.png', names(PUBLIC))).toBe(false)
    expect(await leadsInside('https://evil.example/', names(['192.168.1.1']))).toBe(true)
    expect(await leadsInside('https://evil.example/', names([...PUBLIC, '::1']))).toBe(true)
    expect(await leadsInside('https://gone.example/', names([]))).toBe(true)
  })
  it('asks no DNS server behind a proxy', async () => {
    const behind = names(['10.0.0.1'], 'PROXY proxy.example:3128')
    expect(await leadsInside('https://pictures.example/', behind)).toBe(false)
    expect(behind.asked).toEqual([])
    expect(await leadsInside('http://10.0.0.1/', behind)).toBe(true)
  })
})
