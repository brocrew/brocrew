import { errorMessage } from '@brobot2/runtime/wire-values'
import { whichServerStarted } from '../host-connections'
import type { HostedSession } from './hosted-session'
import { type SessionSlot, onItsWayOut } from './session-slot'

/** What QuitRecord reaches in RuntimeHost, each read only when called. */
interface QuitRecordHost {
  slots(): ReadonlyMap<string, SessionSlot>
  now(): number
  keepThePendingPicks(): void
  keepTheTurnsTheQuitCuts(sessions: readonly HostedSession[]): void
  closedByTheQuit(conversations: readonly string[], at: number): Promise<void>
  whereAMessageIsStillDue(): readonly string[]
  keepTheUsage(): void
  closeAdmission(): void
  rejectWindowWaiters(): void
  closeTheReconciler(): void
}

/**
 * What a quit records before anything of it is torn down: which conversations it closes, so they
 * come back open, the picks still on their way, the turns it cuts and the usage last read. It
 * records once, and after it the host takes no new launch.
 */
export class QuitRecord {
  private recorded = false
  private picks: Promise<PromiseSettledResult<void>[]>[] | undefined

  /** The quit's record of what it closed; it never rejects, and the quit waits for it. */
  private closedRecorded: Promise<void> = Promise.resolve()

  constructor(private readonly host: QuitRecordHost) {}

  /** Whether the quit has begun recording. */
  get quitting(): boolean {
    return this.recorded
  }

  recordOpenForQuit(): Promise<void> {
    if (this.recorded) return this.closedRecorded
    this.recorded = true
    try {
      this.host.keepThePendingPicks()
      const closing = this.whatTheQuitCloses()
      this.host.keepTheTurnsTheQuitCuts(
        closing.filter(
          (session) => !whichServerStarted(session.connection, session.handle).onServer,
        ),
      )
      this.closedRecorded = this.recordWhatTheQuitClosed(closing)
      this.host.keepTheUsage()
    } finally {
      this.host.closeAdmission()
      this.host.rejectWindowWaiters()
      this.host.closeTheReconciler()
    }
    return this.closedRecorded
  }

  /** The record of what the quit closed, once it is written or has failed. */
  whenRecorded(): Promise<void> {
    return this.closedRecorded
  }

  /** A person's pick still being saved: the quit waits for it before it ends. */
  theQuitWaitsFor(save: Promise<void>): void {
    ;(this.picks ??= []).push(Promise.allSettled([save]))
  }

  /** The saves of the picks the quit waits for, none until one is asked for. */
  get pickSaves(): readonly Promise<PromiseSettledResult<void>[]>[] | undefined {
    return this.picks
  }

  private whatTheQuitCloses(): readonly HostedSession[] {
    return [...this.host.slots().values()].flatMap((slot) => {
      const session = slot.session
      if (session === null) return []
      if (onItsWayOut(slot)) return []
      const status = session.handle.status()
      if (status === 'errored') return []
      if (status === 'ended') return []
      return [session]
    })
  }

  /**
   * Keep the quit's open-conversation list before asynchronous teardown can delay it: the command
   * is sent before anything else of the quit, and the quit waits for it before it ends.
   */
  private async recordWhatTheQuitClosed(closing: readonly HostedSession[]): Promise<void> {
    const closed = [...closing.map(({ id }) => id), ...this.host.whereAMessageIsStillDue()]
    if (closed.length === 0) return
    try {
      await this.host.closedByTheQuit(closed, this.host.now())
    } catch (error) {
      console.warn(
        `runtime host could not record the ${closed.length} conversation(s) this quit closed — ` +
          `they will come back closed rather than open: ${errorMessage(error)}`,
      )
    }
  }
}
