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
  private asked = 0
  /** Items lost from the count while rows became unreadable; not new when they come back. */
  private leftOut = 0
  private rises = 0

  constructor(
    private readonly effects: AttentionSignalEffects,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** The first count is the baseline, so opening the app on a full list summons nothing. */
  counted(count: number, enabled: boolean, unread = 0, asked = 0): void {
    if (this.arrived(count, unread) > 0 || this.askedMore(asked, unread))
      this.rises = Math.min(this.rises + 1, MAX_ATTENTION_ARRIVAL)
    this.heard = count
    this.unread = unread
    this.asked = asked
    this.update({ enabled, count, arrival: this.rises })
  }

  /** A question that comes as other work moves on is new, though the sum stays. */
  private askedMore(asked: number, unread: number): boolean {
    return this.heard !== null && unread === this.unread && asked > this.asked
  }

  /**
   * With unread unchanged, any rise is new, so a row that stays unreadable hides no later arrival.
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
