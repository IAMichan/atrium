import type { AtriumClient } from '@/api/http'
import type { Call } from '@/api/types'
import { AUDIO, VIDEO, type Frame } from './frames'
import { Link } from './link'
import { Peer, type PeerStart } from './peer'
import { openScreen, sendCamera, type Camera, type Screen } from './picture'
export { canEncode } from './picture'
import { Room } from './room'
import { openSound, type Sound } from './sound'

export interface PeerState {
  muted: boolean
  video: boolean
  rotation: number
}

/** Pictures that come through the core are on a canvas. */
export type Pictures = Record<number, MediaStream | HTMLCanvasElement>

/** How long a group call may be without a connection. */
const GIVE_UP_AFTER = 20_000
const CONNECT_AGAIN = 1000

export interface SessionHandlers {
  /** What the other person does with their microphone and camera, when only this window hears it. */
  peer(state: PeerState): void
  /** Their picture, for a video element. Pictures that come through the core are on the canvas. */
  video(stream: MediaStream): void
  /** What people in a group call show, by their stream. */
  pictures(pictures: Pictures): void
  /** Somebody could not be asked to join. */
  notAdded(name: string): void
  /** The own camera stopped working. */
  cameraFailed(): void
  /** There is no sound at all, so the call is of no use. */
  soundFailed(): void
}

interface SignalMessage extends PeerStart {
  type?: string
  message?: unknown
  name?: unknown
  params?: unknown
  people?: unknown
}

/** The sound and picture of one call in this window. */
export class Session {
  /** Shows the other person when the pictures come through the core. It lives as long as the call. */
  readonly canvas = document.createElement('canvas')
  private link: Link
  private sound: Sound | null = null
  private screen: Screen | null = null
  private sending: Camera | null = null
  private peer: Peer | null = null
  private voice: HTMLAudioElement | null = null
  /** Of a group call: a picture for each person, or one connection for all of them. */
  private screens = new Map<number, Screen>()
  private drawn: Record<number, HTMLCanvasElement> = {}
  private room: Room | null = null
  private people: unknown = []
  private voices = new Map<MediaStreamTrack, HTMLAudioElement>()
  private streams = new Map<MediaStreamTrack, MediaStream>()
  private givingUp: ReturnType<typeof setTimeout> | undefined
  private again: ReturnType<typeof setTimeout> | undefined
  private camera: MediaStream | null = null
  private muted = false
  private closed = false

  constructor(
    api: AtriumClient,
    private call: Call,
    client: string,
    private mic: MediaStream,
    camera: MediaStream | null,
    private on: SessionHandlers,
  ) {
    this.camera = camera
    this.link = new Link(api, call.id, client, {
      frame: (frame) => {
        if (frame.kind === AUDIO) this.sound?.play(frame)
        else if (frame.kind === VIDEO) this.show(frame)
      },
      signal: (message) => this.signal(message),
      dropped: () => this.sending?.slow(),
    })
    if (call.media === 'frames') {
      this.screen = openScreen(this.canvas)
      if (camera) this.startSending(camera)
      openSound(mic, (frame) => !this.muted && this.link.send(frame)).then(
        (sound) => {
          if (this.closed) sound.close()
          else this.sound = sound
        },
        (error: unknown) => {
          console.error('The sound of a call could not start', error)
          if (!this.closed) this.on.soundFailed()
        },
      )
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    for (const t of this.mic.getAudioTracks()) t.enabled = !muted
    this.peer?.setMuted(muted)
  }

  /** Sends another picture, or none. `screen` says that it is a screen and not a camera. */
  setCamera(camera: MediaStream | null, screen = false): void {
    stop(this.camera)
    this.camera = camera
    this.sending?.close()
    this.sending = null
    const track = camera?.getVideoTracks()[0] ?? null
    if (this.call.media === 'webrtc') {
      this.peer?.setCamera(track, screen)
      this.room?.setCamera(track, screen)
    } else if (camera) this.startSending(camera, screen)
  }

  /** Somebody turned off their camera, so nothing has to be ready for their picture. */
  rest(stream: number): void {
    this.screens.get(stream)?.close()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.givingUp)
    clearTimeout(this.again)
    this.room?.close()
    this.hear([])
    for (const screen of this.screens.values()) screen.close()
    this.link.close()
    this.sending?.close()
    this.screen?.close()
    this.sound?.close()
    this.peer?.close()
    if (this.voice) this.voice.srcObject = null
    stop(this.mic)
    stop(this.camera)
  }

  private startSending(camera: MediaStream, screen = false): void {
    const [track] = camera.getVideoTracks()
    if (!track) return
    this.sending = sendCamera(
      track,
      (frame) => this.link.send(frame),
      () => this.on.cameraFailed(),
      screen,
    )
  }

  private signal(raw: unknown): void {
    const message = raw as SignalMessage
    if (message.type === 'keyframe') this.sending?.key()
    else if (message.type === 'peer') this.peer?.receive(message.message)
    else if (message.type === 'start' && !this.peer) this.connect(message)
    else if (message.type === 'not_added') this.on.notAdded(String(message.name ?? ''))
    else if (message.type === 'room') this.enter()
    else if (message.type === 'joined') this.room?.joined(message.params)
    else if (message.type === 'people') {
      this.people = message.people
      this.room?.setPeople(message.people)
    }
  }

  /** In a group call the frame says whose picture it is, by the number that is otherwise a time. */
  private show(frame: Frame): void {
    if (!frame.stamp) return this.screen?.show(frame)
    let of = this.screens.get(frame.stamp)
    if (!of) {
      const canvas = document.createElement('canvas')
      const { stamp } = frame
      of = openScreen(canvas, () => {
        this.drawn[stamp] = canvas
        this.on.pictures({ ...this.drawn })
      })
      this.screens.set(stamp, of)
    }
    of.show({ ...frame, stamp: 0 })
  }

  /** Connects to the call of a group, also when Telegram or this window lost the connection. */
  private enter(): void {
    if (this.closed) return
    const [mic] = this.mic.getAudioTracks()
    if (!mic) return this.on.soundFailed()
    clearTimeout(this.again)
    this.room?.close()
    this.givingUp ??= setTimeout(() => this.link.signal({ type: 'lost' }), GIVE_UP_AFTER)
    const room = new Room(mic, this.camera?.getVideoTracks()[0] ?? null, {
      join: (params) => this.link.signal({ type: 'join', params }),
      connected: () => {
        clearTimeout(this.givingUp)
        this.givingUp = undefined
        this.link.signal({ type: 'connected' })
      },
      failed: () => {
        if (this.room !== room) return
        room.close()
        this.givingUp ??= setTimeout(() => this.link.signal({ type: 'lost' }), GIVE_UP_AFTER)
        clearTimeout(this.again)
        this.again = setTimeout(() => this.enter(), CONNECT_AGAIN)
      },
      voices: (tracks) => this.hear(tracks),
      pictures: (tracks) =>
        this.on.pictures(Object.fromEntries([...tracks].map(([n, t]) => [n, this.stream(t)]))),
    })
    this.room = room
    room.setPeople(this.people)
  }

  /** The same one every time, so a picture does not start again when somebody else comes or goes. */
  private stream(track: MediaStreamTrack): MediaStream {
    const stream = this.streams.get(track) ?? new MediaStream([track])
    this.streams.set(track, stream)
    return stream
  }

  /** Plays exactly these. */
  private hear(tracks: MediaStreamTrack[]): void {
    for (const [track, audio] of this.voices) {
      if (tracks.includes(track)) continue
      audio.srcObject = null
      this.voices.delete(track)
    }
    for (const track of tracks) {
      if (this.voices.has(track)) continue
      const audio = new Audio()
      audio.srcObject = new MediaStream([track])
      this.voices.set(track, audio)
      void audio.play().catch(() => undefined)
    }
  }

  private connect(start: PeerStart): void {
    const [mic] = this.mic.getAudioTracks()
    if (!mic) return this.on.soundFailed()
    this.peer = new Peer(start, mic, this.camera?.getVideoTracks()[0] ?? null, this.muted, {
      send: (message) => this.link.signal({ type: 'peer', message }),
      connected: () => this.link.signal({ type: 'connected' }),
      lost: () => this.link.signal({ type: 'lost' }),
      state: (state) => this.on.peer(state),
      track: (track) => {
        const stream = new MediaStream([track])
        if (track.kind === 'video') return this.on.video(stream)
        this.voice = new Audio()
        this.voice.srcObject = stream
        void this.voice.play().catch(() => undefined)
      },
    })
  }
}

export function stop(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop()
}
