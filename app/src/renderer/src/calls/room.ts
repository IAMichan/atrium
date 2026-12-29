import { readLocal, writeRemote, type MediaContent, type Section } from './tgcalls'
import { joinWith, readJoined, readRoom, type Joined, type RoomPerson } from './tgroom'

const AUDIO_BIT_RATE = 32_000
const VIDEO_BIT_RATE = 1_000_000
/** Small letters need more. */
const SCREEN_BIT_RATE = 2_500_000
/** The largest picture to ask for, and what it may be when there are many. */
const TALLEST = 720
const SMALL = 360
/** More pictures than this get to be small ones. */
const FEW = 4
/** How long the connection may be gone before it is made again. */
const PATIENCE = 4000

export interface RoomHandlers {
  /** Tells Telegram how to reach this window. The answer comes back in `joined`. */
  join(params: object): void
  connected(): void
  /** This connection is of no use any more. */
  failed(): void
  /** Everything there is to hear now. */
  voices(tracks: MediaStreamTrack[]): void
  /** The pictures there are now, by the stream of the person. */
  pictures(tracks: Map<number, MediaStreamTrack>): void
}

/** A channel for something of somebody else. When that stops, the next one gets it. */
interface Place {
  mid: string
  kind: 'audio' | 'video'
  /** The stream in it now, null when there is none. */
  ssrc: string | null
  content: MediaContent
}

/** The connection of this window to the call of a Telegram group. */
export class Room {
  private pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' })
  private data: RTCDataChannel
  private camera: RTCRtpTransceiver
  private screen = false
  private server: Joined | null = null
  private people: RoomPerson[] = []
  private places: Place[] = []
  private work: Promise<void> = Promise.resolve()
  private version = 1
  private closed = false
  private waiting: ReturnType<typeof setTimeout> | undefined

  constructor(
    mic: MediaStreamTrack,
    camera: MediaStreamTrack | null,
    private on: RoomHandlers,
  ) {
    this.pc.addTransceiver(mic, { direction: 'sendonly' })
    // Always there: Telegram has to know the number of the picture from the start.
    this.camera = this.pc.addTransceiver(camera ?? 'video', { direction: 'sendonly' })
    const codecs = RTCRtpSender.getCapabilities('video')?.codecs ?? []
    const wanted = ['video/vp8', 'video/rtx'].flatMap((type) =>
      codecs.filter((c) => c.mimeType.toLowerCase() === type),
    )
    if (wanted.length > 0) this.camera.setCodecPreferences?.(wanted)
    this.data = this.pc.createDataChannel('data')
    this.data.onopen = () => this.ask()
    this.pc.onconnectionstatechange = () => this.watch()
    this.then(async () => {
      await this.pc.setLocalDescription()
      const params = joinWith(readLocal(this.pc.localDescription?.sdp ?? ''))
      if (params) this.on.join(params)
      else this.on.failed()
    })
  }

  close(): void {
    this.closed = true
    clearTimeout(this.waiting)
    this.pc.close()
  }

  /** The answer of Telegram to `join`. */
  joined(raw: unknown): void {
    this.then(async () => {
      if (this.server) return
      const server = readJoined(raw)
      if (!server) return this.on.failed()
      this.server = server
      await this.pc.setRemoteDescription({ type: 'answer', sdp: this.remote() })
      for (const candidate of server.candidates)
        await this.pc.addIceCandidate({ candidate, sdpMLineIndex: 0 }).catch(() => undefined)
      for (const { sender } of this.pc.getTransceivers()) await this.limit(sender)
      await this.listen()
    })
  }

  /** Who is there and what they send. */
  setPeople(raw: unknown): void {
    this.people = readRoom(raw)
    this.then(() => this.listen())
  }

  /** The picture to send: of the camera or of a screen. */
  setCamera(track: MediaStreamTrack | null, screen: boolean): void {
    this.then(async () => {
      this.screen = screen
      await this.camera.sender.replaceTrack(track)
      await this.limit(this.camera.sender)
    })
  }

  private then(run: () => void | Promise<void>): void {
    this.work = this.work
      .then(() => (this.closed ? undefined : run()))
      .catch((error: unknown) => {
        if (this.closed) return
        console.error('A step of the group call went wrong', error)
        // Half a description cannot be repaired, a new connection can.
        this.on.failed()
      })
  }

  private async limit(sender: RTCRtpSender): Promise<void> {
    const parameters = sender.getParameters()
    const [encoding] = parameters.encodings ?? []
    if (!encoding) return
    const video = this.screen ? SCREEN_BIT_RATE : VIDEO_BIT_RATE
    encoding.maxBitrate = sender === this.camera.sender ? video : AUDIO_BIT_RATE
    // Only a wish: the call works without it.
    await sender.setParameters(parameters).catch(() => undefined)
  }

  /** Makes the channels fit what people send now. */
  private async listen(): Promise<void> {
    if (!this.server) return
    if (this.place()) {
      await this.pc.setRemoteDescription({ type: 'offer', sdp: this.remote(true) })
      await this.pc.setLocalDescription()
    }
    const tracks = new Map(
      this.pc.getTransceivers().map((t) => [t.mid ?? '', t.receiver.track] as const),
    )
    const of = (ssrc: string): MediaStreamTrack | undefined =>
      tracks.get(this.places.find((p) => p.ssrc === ssrc)?.mid ?? '-')
    this.on.voices(this.people.flatMap((p) => p.audio.flatMap((ssrc) => of(ssrc) ?? [])))
    const pictures = new Map<number, MediaStreamTrack>()
    for (const p of this.people) {
      const track = p.video && of(p.video.ssrc)
      if (track) pictures.set(p.stream, track)
    }
    this.on.pictures(pictures)
    this.ask()
  }

  /** Gives every stream a place. It returns whether something changed. */
  private place(): boolean {
    const { server } = this
    if (!server) return false
    const wanted = new Map<string, MediaContent>()
    for (const { audio, video } of this.people) {
      for (const ssrc of audio)
        wanted.set(ssrc, { type: 'audio', ssrc, ssrcGroups: [], ...server.audio })
      if (!video) continue
      const { ssrc, repair } = video
      const ssrcGroups = repair ? [{ semantics: 'FID', ssrcs: [ssrc, repair] }] : []
      wanted.set(ssrc, { type: 'video', ssrc, ssrcGroups, ...server.video })
    }
    let changed = false
    for (const p of this.places) {
      if (p.ssrc && !wanted.has(p.ssrc)) {
        p.ssrc = null
        changed = true
      }
      if (p.ssrc) wanted.delete(p.ssrc)
    }
    for (const [ssrc, content] of wanted) {
      changed = true
      const free = this.places.find((p) => !p.ssrc && p.kind === content.type)
      if (free) Object.assign(free, { ssrc, content })
      else this.places.push({ mid: `r${this.places.length}`, kind: content.type, ssrc, content })
    }
    return changed
  }

  /** The side of the server as a description: the own channels, and those of the others. */
  private remote(offers = false): string {
    const { setup, audio, video } = this.server as Joined
    const local = readLocal(this.pc.localDescription?.sdp ?? '').sections
    const sections: Section[] = local.flatMap((s): Section[] => {
      if (s.kind === 'application') return [s]
      if (this.places.some((p) => p.mid === s.mid)) return []
      const { payloadTypes, rtpExtensions } = s.kind === 'audio' ? audio : video
      const own = s.content
      const main = payloadTypes.find(
        (p) => p.name.toLowerCase() === (s.kind === 'audio' ? 'opus' : 'vp8'),
      )
      return [
        {
          ...s,
          direction: main ? 'recvonly' : 'inactive',
          content: own && {
            ...own,
            payloadTypes: main
              ? payloadTypes.filter((p) => p === main || p.parameters.apt === String(main.id))
              : own.payloadTypes,
            // A number for something else than was offered would confuse both sides.
            rtpExtensions: rtpExtensions.filter((e) =>
              own.rtpExtensions.some((o) => o.id === e.id && o.uri === e.uri),
            ),
          },
        },
      ]
    })
    if (offers)
      for (const { mid, kind, ssrc, content } of this.places)
        sections.push({ mid, kind, direction: ssrc ? 'sendonly' : 'inactive', content })
    this.version += 1
    return writeRemote(setup, 'passive', sections, this.version, true)
  }

  /** The server only sends the pictures that are asked for. */
  private ask(): void {
    if (this.data.readyState !== 'open') return
    const seen = this.people.flatMap((p) => p.video?.endpoint ?? [])
    const maxHeight = seen.length > FEW ? SMALL : TALLEST
    this.data.send(
      JSON.stringify({
        colibriClass: 'ReceiverVideoConstraints',
        defaultConstraints: { maxHeight: 0 },
        onStageEndpoints: [],
        constraints: Object.fromEntries(seen.map((e) => [e, { minHeight: 180, maxHeight }])),
      }),
    )
  }

  private watch(): void {
    if (this.closed) return
    const state = this.pc.connectionState
    if (state === 'connected') {
      clearTimeout(this.waiting)
      this.waiting = undefined
      this.on.connected()
    } else if (state === 'failed') this.on.failed()
    else if (state === 'disconnected')
      this.waiting ??= setTimeout(() => {
        if (!this.closed) this.on.failed()
      }, PATIENCE)
  }
}
