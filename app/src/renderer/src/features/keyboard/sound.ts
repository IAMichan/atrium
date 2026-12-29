let context: AudioContext | null = null

/** The short tap of a key. */
export function playKey(): void {
  try {
    context ??= new AudioContext()
    void context.resume()
    const now = context.currentTime
    const tone = context.createOscillator()
    const volume = context.createGain()
    tone.type = 'triangle'
    tone.frequency.setValueAtTime(1700, now)
    tone.frequency.exponentialRampToValueAtTime(400, now + 0.02)
    volume.gain.setValueAtTime(0.12, now)
    volume.gain.exponentialRampToValueAtTime(0.001, now + 0.035)
    tone.connect(volume).connect(context.destination)
    tone.start(now)
    tone.stop(now + 0.04)
  } catch {
    // Then without a sound.
  }
}
