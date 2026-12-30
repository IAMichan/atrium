import { setTimeout as sleep } from 'node:timers/promises'

/**
 * Who goes first at a model on a computer, which answers one question at a time. The rest of a
 * message that somebody is writing goes before answers that are only made ready, and a question
 * about a text that has changed since gives its place to the new one.
 */

/** A program such as Ollama lets a model go after five minutes without questions. */
const AWAKE_MS = 4 * 60_000
/** Somebody who writes soon has the next question. */
const QUIET_MS = 1500
/** After this many the next question may finish, or a slow model would never get to say anything. */
const MOST_STOPS = 2
const LOOK_MS = 100

type Run<T> = (signal: AbortSignal) => Promise<T>

interface Job {
  start: () => Promise<void>
  drop: () => void
}

interface Lane {
  stop: AbortController
  next: Job | null
}

interface Place {
  /** Questions of somebody who writes. */
  busy: number
  quietFrom: number
  later: Map<AbortController, string>
}

export class Turns {
  private readonly lanes = new Map<string, Lane>()
  private readonly places = new Map<string, Place>()
  /** When a model last answered, and how many questions were stopped since. */
  private readonly models = new Map<string, { at: number; stops: number }>()

  /** For somebody who waits. In the same lane only the newest question counts: null for the others. */
  first<T>(lane: string, base: string, model: string, run: Run<T>): Promise<T | null> {
    return new Promise<T | null>((resolve, reject) => {
      const job: Job = {
        start: async () => {
          const stop = new AbortController()
          this.lanes.set(lane, { stop, next: null })
          const place = this.place(base)
          for (const [other, its] of place.later) if (this.mayStop(base, its)) other.abort()
          place.busy += 1
          try {
            resolve(await this.ask(base, model, run, stop.signal))
          } catch (error) {
            if (stop.signal.aborted) resolve(null)
            else reject(error instanceof Error ? error : new Error(String(error)))
          }
          place.busy -= 1
          place.quietFrom = Date.now() + QUIET_MS
          const next = this.lanes.get(lane)?.next
          this.lanes.delete(lane)
          await next?.start()
        },
        drop: () => resolve(null),
      }
      const now = this.lanes.get(lane)
      if (!now) return void job.start()
      now.next?.drop()
      now.next = job
      if (!now.stop.signal.aborted && this.mayStop(base, model)) now.stop.abort()
    })
  }

  /** For what nobody waits for: it starts again after a question that went first. */
  async later<T>(base: string, model: string, run: Run<T>): Promise<T> {
    const place = this.place(base)
    for (;;) {
      while (place.busy > 0 || Date.now() < place.quietFrom)
        await sleep(Math.max(place.quietFrom - Date.now(), LOOK_MS))
      const stop = new AbortController()
      place.later.set(stop, model)
      try {
        return await this.ask(base, model, run, stop.signal)
      } catch (error) {
        if (!stop.signal.aborted) throw error
      } finally {
        place.later.delete(stop)
      }
    }
  }

  private async ask<T>(base: string, model: string, run: Run<T>, signal: AbortSignal): Promise<T> {
    const answer = await run(signal)
    this.models.set(`${base}\n${model}`, { at: Date.now(), stops: 0 })
    return answer
  }

  /** Not while the model is still loading: Ollama then starts over with that. */
  private mayStop(base: string, model: string): boolean {
    const known = this.models.get(`${base}\n${model}`)
    if (!known || Date.now() - known.at > AWAKE_MS || known.stops >= MOST_STOPS) return false
    known.stops += 1
    return true
  }

  private place(base: string): Place {
    const place = this.places.get(base) ?? { busy: 0, quietFrom: 0, later: new Map() }
    this.places.set(base, place)
    return place
  }
}
