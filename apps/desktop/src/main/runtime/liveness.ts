import {
  isReasoning,
  MAY_STILL_BE_READING,
  stallNotice,
  unrefTimers,
  type RuntimeEvent,
  type UnrefTimers,
} from '@brobot2/runtime'
import type { SessionLiveness } from '../../shared/runtime-ipc'

/**
 * Liveness is judged from behaviour, not a PID: the Claude subprocess belongs to the Agent SDK
 * and the host never holds its handle. Silence is measured, not duration: activity restarts
 * the window, and a waiting_permission card stops the watch. `working` also covers a burst
 * the provider started itself.
 */

/**
 * Matches the runtime stall watchdog (DEFAULT_STALL_TIMEOUT_MS, not exported by @brobot2/runtime)
 * so the header and the transcript notice agree. test/liveness.test.ts fails if they drift.
 */
export const DEFAULT_SILENCE_WINDOW_MS = 120_000

export interface LivenessOptions {
  windowMs?: number
  now?: () => number
  timers?: UnrefTimers
}

/**
 * Calls onChange only when the state changes, so the renderer is not woken for a state
 * it already shows.
 */
export class LivenessTracker {
  private state: SessionLiveness
  private working = false
  /** Whether the last event was the model reasoning, so a silence after it is said as thinking. */
  private afterReasoning = false
  /** Whether the runtime said of this silence that the model may still be reading. */
  private maybeReads = false
  private handle: unknown = null
  private readonly windowMs: number
  private readonly now: () => number
  private readonly timers: UnrefTimers

  constructor(
    private readonly onChange: (liveness: SessionLiveness) => void,
    options: LivenessOptions = {},
  ) {
    this.windowMs = options.windowMs ?? DEFAULT_SILENCE_WINDOW_MS
    this.now = options.now ?? Date.now
    this.timers = options.timers ?? unrefTimers
    this.state = { state: 'live', since: this.now() }
  }

  get current(): SessionLiveness {
    return this.state
  }

  private get frozen(): boolean {
    return this.state.state === 'ended' || this.state.state === 'errored'
  }

  /**
   * Called before the event is sent, so the renderer never sees an event that contradicts
   * the liveness beside it.
   */
  observe(event: RuntimeEvent): void {
    if (this.frozen) return

    switch (event.type) {
      case 'status':
        if (event.state === 'ended') return this.terminal('ended')
        if (event.state === 'errored') return this.terminal('errored')
        // A card waiting on the user is not a stall — stop watching until it is answered.
        this.working = event.state === 'working'
        break
      case 'session':
        if (event.state === 'ended') return this.terminal('ended')
        break
      case 'error':
        // An error the transcript explains in words of its own adds no detail to the header.
        if (event.fatal)
          return this.terminal(
            'errored',
            event.cause || event.didNotStart || event.programStopped ? undefined : event.message,
          )
        // The runtime's own stall notice reports this silence; it is not proof of life.
        if (event.stall) {
          if (event.message === MAY_STILL_BE_READING) this.mayBeReading()
          return
        }
        break
      default:
        break
    }

    this.afterReasoning = isReasoning(event)
    this.activity()
  }

  stop(): void {
    this.clear()
  }

  disconnect(): void {
    if (!this.frozen) {
      this.clear()
      this.set({ state: 'disconnected', since: this.now() })
    }
  }

  /** The header then says what the conversation's own notice says, whichever comes first. */
  private mayBeReading(): void {
    this.maybeReads = true
    if (this.state.state === 'silent') this.set({ ...this.state, detail: MAY_STILL_BE_READING })
  }

  private activity(): void {
    this.clear()
    this.maybeReads = false
    if (this.state.state !== 'live') this.set({ state: 'live', since: this.now() })
    if (!this.working) return
    const quietFrom = this.now()
    this.handle = this.timers.setTimeout(() => {
      this.handle = null
      if (this.frozen || !this.working) return
      this.set({
        // When the silence STARTED, not when we concluded it had: the provider has
        // already been quiet for a whole window by now, and a counter starting at 0s
        // would understate the stall at the exact moment it starts mattering.
        since: quietFrom,
        state: 'silent',
        ...(this.afterReasoning
          ? { detail: stallNotice(this.windowMs, true), thinking: true as const }
          : {
              detail: this.maybeReads
                ? MAY_STILL_BE_READING
                : `no activity for ${Math.round(this.windowMs / 1000)}s — the provider may be busy, rate-limited, or stalled; you can interrupt`,
            }),
      })
    }, this.windowMs)
  }

  private terminal(state: 'ended' | 'errored', detail?: string): void {
    this.clear()
    this.working = false
    this.set(
      detail === undefined ? { state, since: this.now() } : { state, since: this.now(), detail },
    )
  }

  private set(liveness: SessionLiveness): void {
    this.state = liveness
    this.onChange(liveness)
  }

  private clear(): void {
    if (this.handle !== null) {
      this.timers.clearTimeout(this.handle)
      this.handle = null
    }
  }
}
