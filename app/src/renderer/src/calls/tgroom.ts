/**
 * What Telegram says about the call of a group. There everybody has one connection, to a server that
 * passes on what the others send. The server uses the words of Jitsi, on which it is built.
 */
import {
  knownOnly,
  list,
  object,
  payloadType,
  Refused,
  unique,
  usableCandidate,
  whole,
  word,
  type InitialSetup,
  type LocalDescription,
  type MediaContent,
  type PayloadType,
  type Raw,
} from './tgcalls'

type Codecs = Pick<MediaContent, 'payloadTypes' | 'rtpExtensions'>

/** The side of the server of the connection. */
export interface Joined {
  setup: InitialSetup
  candidates: string[]
  audio: Codecs
  video: Codecs
}

/** What somebody in the room sends. The numbers of streams are text, as in the rest of a call. */
export interface RoomPerson {
  /** The same as `stream` of a CallPerson. */
  stream: number
  audio: string[]
  video: { endpoint: string; ssrc: string; repair?: string } | null
}

const feedback = (...types: string[]) =>
  types.map((t) => {
    const [type = '', subtype = ''] = t.split(' ')
    return { type, subtype }
  })

const LEVEL = { id: 1, uri: 'urn:ietf:params:rtp-hdrext:ssrc-audio-level' }
const TIMES = [
  { id: 2, uri: 'http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time' },
  { id: 3, uri: 'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01' },
]

/** What every app of Telegram uses. The server leaves it out for a kind that it finds obvious. */
const AUDIO: Codecs = {
  payloadTypes: [
    {
      id: 111,
      name: 'opus',
      clockrate: 48000,
      channels: 2,
      parameters: { minptime: '10', useinbandfec: '1' },
      feedbackTypes: feedback('transport-cc'),
    },
  ],
  rtpExtensions: [LEVEL, ...TIMES],
}
const VIDEO: Codecs = {
  payloadTypes: [
    {
      id: 100,
      name: 'VP8',
      clockrate: 90000,
      channels: 0,
      parameters: {},
      feedbackTypes: feedback('goog-remb', 'transport-cc', 'ccm fir', 'nack', 'nack pli'),
    },
    {
      id: 101,
      name: 'rtx',
      clockrate: 90000,
      channels: 0,
      parameters: { apt: '100' },
      feedbackTypes: [],
    },
  ],
  rtpExtensions: [...TIMES, { id: 13, uri: 'urn:3gpp:video-orientation' }],
}

/** The same as in a call with one person, but with other names for the parts. */
function serverType(raw: Raw): PayloadType {
  const parameters = Object.entries(object(raw.parameters ?? {}))
  return payloadType({
    ...raw,
    parameters: Object.fromEntries(
      parameters.map(([k, v]) => [k, typeof v === 'number' ? String(v) : v]),
    ),
    feedbackTypes: raw['rtcp-fbs'],
  })
}

function codecs(raw: unknown, type: 'audio' | 'video', usual: Codecs): Codecs {
  if (raw === undefined || raw === null) return usual
  const given = object(raw)
  const { payloadTypes } = knownOnly({
    type,
    ssrc: '',
    ssrcGroups: [],
    rtpExtensions: [],
    payloadTypes: list(given['payload-types'], 64).map(serverType),
  })
  if (payloadTypes.length === 0) return usual
  unique(payloadTypes.map((p) => p.id))
  const rtpExtensions = list(given['rtp-hdrexts'], 32).map((e) => ({
    id: whole(e.id, 1, 255),
    uri: word(e.uri, /^[\x21-\x7e]{1,256}$/),
  }))
  unique(rtpExtensions.map((e) => e.id))
  return { payloadTypes, rtpExtensions }
}

const PART = /^[A-Za-z0-9.:_-]{1,64}$/

function candidate(raw: Raw): string | null {
  const text = (key: string): string =>
    word(typeof raw[key] === 'number' ? String(raw[key]) : raw[key], PART)
  // Only a direct way: there is no server in between to a server.
  if (text('type') !== 'host' || text('protocol').toLowerCase() !== 'udp') return null
  return usableCandidate(
    `candidate:${text('foundation')} ${text('component')} udp ${text('priority')} ${text('ip')} ${text('port')} typ host`,
  )
}

function guarded<T>(read: () => T): T | null {
  try {
    return read()
  } catch (error) {
    if (error instanceof Refused) return null
    throw error
  }
}

/** Reads the answer of the server, or gives null when something is wrong with it. */
export const readJoined = (raw: unknown): Joined | null =>
  guarded(() => {
    const answer = object(raw)
    const transport = object(answer.transport)
    const fingerprints = list(transport.fingerprints, 8).map((f) => ({
      hash: word(f.hash, /^sha-(1|224|256|384|512)$/i),
      setup: 'passive',
      fingerprint: word(f.fingerprint, /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){19,63}$/),
    }))
    if (fingerprints.length === 0) throw new Refused()
    return {
      setup: {
        '@type': 'InitialSetup',
        ufrag: word(transport.ufrag, /^[A-Za-z0-9+/=_-]{4,256}$/),
        pwd: word(transport.pwd, /^[A-Za-z0-9+/=_-]{22,256}$/),
        renomination: false,
        fingerprints,
      },
      candidates: list(transport.candidates, 64).flatMap((c) => candidate(c) ?? []),
      audio: codecs(answer.audio, 'audio', AUDIO),
      video: codecs(answer.video, 'video', VIDEO),
    }
  })

const stream = (value: unknown): string => String(whole(value, 1, 0xffffffff))

function person(raw: Raw): RoomPerson {
  if (!Array.isArray(raw.audio) || raw.audio.length > 4) throw new Refused()
  const video = raw.video === undefined || raw.video === null ? null : object(raw.video)
  const groups = list(video?.groups, 16).map((g) => {
    if (!Array.isArray(g.sources) || g.sources.length > 8) throw new Refused()
    return { semantics: g.semantics, sources: unique(g.sources.map(stream)) }
  })
  // Somebody can send more than one size. The server puts the size that fits in the first stream.
  const ssrc = (groups.find((g) => g.semantics === 'SIM') ?? groups[0])?.sources[0]
  const repair = groups.find((g) => g.semantics === 'FID' && g.sources[0] === ssrc)?.sources[1]
  return {
    stream: whole(raw.stream, 1, 0xffffffff),
    // Who is there but never had a microphone has none.
    audio: unique(raw.audio.filter((n) => n !== 0).map(stream)),
    video:
      video && ssrc
        ? {
            endpoint: word(video.endpoint, /^[\x20-\x7e]{1,128}$/),
            ssrc,
            ...(repair && { repair }),
          }
        : null,
  }
}

/** Reads who is in the room. Somebody about whom something is wrong is left out. */
export function readRoom(raw: unknown): RoomPerson[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 200).flatMap((p) => guarded(() => person(object(p))) ?? [])
}

/** What Telegram needs to know to let this window in. It has the numbers as signed ones. */
export function joinWith(local: LocalDescription): object | null {
  const of = (kind: 'audio' | 'video') => local.sections.find((s) => s.kind === kind)?.content
  const signed = (ssrc: string): number => Number(ssrc) | 0
  const audio = of('audio')
  if (!audio?.ssrc) return null
  return {
    ufrag: local.ufrag,
    pwd: local.pwd,
    fingerprints: local.fingerprints.map((f) => ({ ...f, setup: 'active' })),
    ssrc: signed(audio.ssrc),
    'ssrc-groups': (of('video')?.ssrcGroups ?? []).map((g) => ({
      semantics: g.semantics,
      sources: g.ssrcs.map(signed),
    })),
  }
}
