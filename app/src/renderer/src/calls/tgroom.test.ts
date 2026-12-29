import { describe, expect, it } from 'vitest'
import { readLocal } from './tgcalls'
import { joinWith, readJoined, readRoom } from './tgroom'

const FINGERPRINT = Array(32).fill('AB').join(':')
const answer = (change: object = {}, transport: object = {}) => ({
  transport: {
    ufrag: 'serv',
    pwd: 'x'.repeat(24),
    fingerprints: [{ hash: 'sha-256', setup: 'passive', fingerprint: FINGERPRINT }],
    candidates: [
      {
        foundation: '1',
        component: '1',
        protocol: 'udp',
        priority: '2130706431',
        ip: '192.0.2.1',
        port: '32001',
        type: 'host',
        generation: '0',
      },
    ],
    ...transport,
  },
  ...change,
})

describe('the answer of the server', () => {
  it('uses what every app has when it says nothing about the codecs', () => {
    const joined = readJoined(answer())
    expect(joined?.candidates).toEqual(['candidate:1 1 udp 2130706431 192.0.2.1 32001 typ host'])
    expect(joined?.audio.payloadTypes.map((p) => p.name)).toEqual(['opus'])
    expect(joined?.video.payloadTypes.map((p) => p.id)).toEqual([100, 101])
  })

  it('reads its codecs, and leaves out those that are not used here', () => {
    const type = (id: number, name: string, parameters: object) => ({
      id,
      name,
      clockrate: 90000,
      parameters,
      'rtcp-fbs': [{ type: 'nack', subtype: 'pli' }],
    })
    const video = {
      endpoint: 'me',
      'payload-types': [
        type(120, 'VP8', {}),
        type(121, 'rtx', { apt: 120 }),
        type(122, 'H265', {}),
      ],
      'rtp-hdrexts': [{ id: 3, uri: 'urn:x' }],
    }
    const joined = readJoined(answer({ video }))
    expect(joined?.video.payloadTypes.map((p) => p.id)).toEqual([120, 121])
    expect(joined?.video.payloadTypes[1]?.parameters).toEqual({ apt: '120' })
    expect(joined?.video.rtpExtensions).toEqual([{ id: 3, uri: 'urn:x' }])
  })

  it.each([
    ['nothing', null],
    ['no keys', answer({}, { fingerprints: [] })],
    ['a line of its own in the name', answer({}, { ufrag: 'serv\r\na=x' })],
    ['a line of its own in a route', answer({}, { candidates: [{ type: 'host\r\na=x' }] })],
  ])('refuses %s', (_, raw) => {
    expect(readJoined(raw)).toBeNull()
  })
})

describe('the people in the room', () => {
  const group = (semantics: string, ...sources: number[]) => ({ semantics, sources })

  it('takes the main size of a picture and its repair', () => {
    const groups = [group('SIM', 5, 6, 7), group('FID', 5, 15), group('FID', 6, 16)]
    expect(readRoom([{ stream: 1, audio: [9], video: { endpoint: 'e1', groups } }])).toEqual([
      { stream: 1, audio: ['9'], video: { endpoint: 'e1', ssrc: '5', repair: '15' } },
    ])
  })

  it('leaves out only who is wrong', () => {
    const good = { stream: 2, audio: [0, 4294967293] }
    expect(
      readRoom([good, { stream: 0, audio: [1] }, { stream: 3, audio: ['1\r\n'] }, 'x']),
    ).toEqual([{ stream: 2, audio: ['4294967293'], video: null }])
    expect(readRoom('x')).toEqual([])
  })
})

it('says how to reach this window, with signed numbers', () => {
  const sdp = [
    'v=0',
    'a=ice-ufrag:abcd',
    'a=ice-pwd:secret',
    `a=fingerprint:sha-256 ${FINGERPRINT}`,
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'a=mid:0',
    'a=rtpmap:111 opus/48000/2',
    'a=ssrc:4294967293 cname:x',
    'm=video 9 UDP/TLS/RTP/SAVPF 96',
    'a=mid:1',
    'a=rtpmap:96 VP8/90000',
    'a=ssrc-group:FID 7 4294967295',
    'a=ssrc:7 cname:x',
  ].join('\r\n')
  expect(joinWith(readLocal(sdp))).toEqual({
    ufrag: 'abcd',
    pwd: 'secret',
    fingerprints: [{ hash: 'sha-256', fingerprint: FINGERPRINT, setup: 'active' }],
    ssrc: -3,
    'ssrc-groups': [{ semantics: 'FID', sources: [7, -1] }],
  })
  expect(joinWith(readLocal('v=0'))).toBeNull()
})
