import { MAX_ATTENTION_ARRIVAL, type AttentionSignal } from '../shared/attention-signals'

export interface AttentionSignalEffects {
  readonly platform: string
  isFocused(): boolean
  badge(count: number): void
  bounce(kind: 'informational'): number | undefined
  cancelBounce(id: number): void
  flash(active: boolean): void
  overlay(count: number): void
}

/** A burst gets one summons; no delayed timer replays arrivals after focus or disable. */
export const ATTENTION_SIGNAL_INTERVAL_MS = 3_000

/** The native signs for what waits on the person: one owner, whichever windows are open. */
export class AttentionSignals {
  private initialized = false
  private enabled = false
  private count = -1
  private bounce: number | undefined
  private arrival = 0
  private lastSummonedAt = -Infinity
  private heard: number | null = null
  private unread = 0
  /** Items that went when more rows became unreadable: reading them again is not new (892). */
  private leftOut = 0
  private rises = 0

  constructor(
    private readonly effects: AttentionSignalEffects,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /**
   * 731 · how much waits on the person changed. ⚑ A new item is the number going up; the first count
   * of a run is the baseline, so opening the app on a full list bounces nothing.
   */
  counted(count: number, enabled: boolean, unread = 0): void {
    if (this.arrived(count, unread) > 0)
      this.rises = Math.min(this.rises + 1, MAX_ATTENTION_ARRIVAL)
    this.heard = count
    this.unread = unread
    this.update({ enabled, count, arrival: this.rises })
  }

  /**
   * How many of the count's rise are new. When more rows become unreadable, what went with them is
   * expected back; when fewer are, that many of the rise are those. Otherwise a rise is new, so a
   * row that can never be read hides no later arrival.
   */
  private arrived(count: number, unread: number): number {
    if (this.heard === null) return 0
    const rise = count - this.heard
    if (unread > this.unread) this.leftOut += Math.max(0, -rise)
    if (unread >= this.unread) return rise
    const fresh = rise - this.leftOut
    this.leftOut = unread === 0 ? 0 : Math.max(0, this.leftOut - Math.max(0, rise))
    return fresh
  }

  /** The person turned the signs on or off: the same count, shown or cleared, with no new item. */
  preferenceChanged(enabled: boolean): void {
    this.update({ enabled, count: this.heard ?? 0, arrival: this.rises })
  }

  update(signal: AttentionSignal): void {
    const freshArrival = signal.arrival > this.arrival
    this.arrival = Math.max(this.arrival, signal.arrival)
    const count = signal.enabled ? signal.count : 0
    if (count !== this.count) {
      if (this.effects.platform === 'win32') this.effects.overlay(count)
      else this.effects.badge(count)
      this.count = count
    }
    if (count === 0 || !signal.enabled) this.stop()
    if (
      this.initialized &&
      this.enabled &&
      signal.enabled &&
      count > 0 &&
      freshArrival &&
      !this.effects.isFocused() &&
      this.now() - this.lastSummonedAt >= ATTENTION_SIGNAL_INTERVAL_MS
    ) {
      this.lastSummonedAt = this.now()
      if (this.effects.platform === 'darwin') {
        this.stop()
        this.bounce = this.effects.bounce('informational')
      } else if (this.effects.platform === 'win32') {
        this.effects.flash(true)
      }
    }
    this.enabled = signal.enabled
    this.initialized = true
  }

  focused(): void {
    this.stop()
  }

  private stop(): void {
    if (this.effects.platform === 'win32') this.effects.flash(false)
    if (this.bounce !== undefined) {
      this.effects.cancelBounce(this.bounce)
      this.bounce = undefined
    }
  }
}
