import type { Line } from './pending'

/** Only one voice or video message plays at a time. */
let playing: HTMLMediaElement | null = null

/** Nor does one that was waited for cut off what was asked for after it. */
export const waited: Line = {}

/** Stops the one that plays, for this one. */
export function playAlone(el: HTMLMediaElement): void {
  if (playing && playing !== el) playing.pause()
  playing = el
  waited.latest = undefined
}

/** It left the screen. */
export function stopped(el: HTMLMediaElement | null): void {
  if (playing === el) playing = null
}
