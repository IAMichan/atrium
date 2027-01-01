import { BlockList, isIP } from 'node:net'

/**
 * Whether a picture in a mail leads to this computer or its network. The core takes out the
 * addresses that show it (insideURL in core/internal/mail). What is left is a name that resolves to
 * an address inside, and a server that sends the picture on to one. Pure, no electron imports.
 */

/** The ranges of core/internal/egress, which says the same for what the core fetches. */
const INSIDE = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  INSIDE.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [
  ['::', 96],
  ['64:ff9b:1::', 48],
  ['2001::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  INSIDE.addSubnet(net, bits, 'ipv6')

/** An IPv4 address inside one of IPv6: "::ffff:7f00:1", or how a network without IPv4 writes it. */
function plain(address: string): string {
  const inner = /^(?:::ffff:|64:ff9b::)([\da-f]{1,4}):([\da-f]{1,4})$/.exec(address)
  if (!inner) return address.replace(/^(?:::ffff:|64:ff9b::)(?=[\d.]+$)/, '')
  const [a, b] = [parseInt(inner[1]!, 16), parseInt(inner[2]!, 16)]
  return [a >> 8, a & 255, b >> 8, b & 255].join('.')
}

/** What cannot be read counts as inside too. */
export function isInsideAddress(address: string): boolean {
  const ip = plain(address.toLowerCase().replace(/%.*$/, ''))
  const kind = isIP(ip)
  return kind === 0 || INSIDE.check(ip, kind === 4 ? 'ipv4' : 'ipv6')
}

const INSIDE_NAMES = /^(?:local|localhost|internal|lan|home|corp|intranet|arpa|onion)$/

export interface Names {
  /** What the browser would use to get there: "DIRECT" or a proxy. */
  proxy(url: string): Promise<string>
  addresses(host: string): Promise<string[]>
}

export async function leadsInside(address: string, names: Names): Promise<boolean> {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return true
  }
  // The URL writes 0x7f000001 and 127.1 as 127.0.0.1 itself.
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (isIP(host)) return isInsideAddress(host)
  const dot = host.lastIndexOf('.')
  if (dot < 0 || INSIDE_NAMES.test(host.slice(dot + 1))) return true
  try {
    // Behind a proxy only the proxy knows the address, and asking here would tell the DNS server.
    if (!/^\s*DIRECT\b/i.test(await names.proxy(url.href))) return false
    const found = await names.addresses(host)
    return found.length === 0 || found.some(isInsideAddress)
  } catch {
    return true // a name without an address has no picture either
  }
}
