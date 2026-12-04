import { errorMessage } from '@brobot2/runtime/wire-values'
import { type PlannedWake } from './schedule-planning'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { FactsAQueueCarries } from '../message-records'
import { type RuntimeEventSink } from '../conversation-caller'
import type { NotStartedBecause } from '@brobot2/runtime'
import { type Provider } from '@brobot2/shared'
import type { RuntimeChangeMessage } from '../../../shared/runtime-ipc'
import type { TranscriptEvent } from '../../../shared/conversation-events'
import type { MailboxKind } from '../../../shared/conversation-events'
import type { WaitingMessage } from '../../db/session-store'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { type AppNotice } from '../../../shared/app-notice'
import type { QueuedMessage } from '../queued-message'
import { NOTHING_SCHEDULED, scheduleHeld } from '../../../shared/agent-state'
import type { ScheduleLevel } from '../../../shared/agent-state-contracts'
import type { ToldNotice } from '../../schedule-attempts-file'
import { type ScheduleStartReservation } from '../schedule-attempts-owner'
import { type IntoItsLedger, type WhereHeldWordsWait, type Startable } from './deliveries'
import { type WordsForTheNextStart, type HostedSession } from './hosted-session'
import { theProviderLostIt, itCanNeverBeReopened } from './reopens'
import { settledWithin } from './host-waits'
import {
  WAKE_CHECK_MS,
  WAKE_RETRY_MAX_MS,
  ITS_JOB_MESSAGES_WERE_NOT_DELIVERED,
  IT_COULD_NOT_WAKE,
  AT_ONCE_START_GAPS,
  type WakeUp,
} from './wakes-and-restarts'
import { type SessionSlot, onItsWayOut } from './session-slot'
import type { LaunchRegistry } from '../launch-registry'

type WakeUpRunsDeps = Pick<RuntimeHostDeps, 'store'>

/** What WakeUpRuns reaches in RuntimeHost, each read only when called. */
interface WakeUpRunsHost {
  appendIntoItsLedger(sessionId: string, row: IntoItsLedger): boolean
  armItsWakeUp(
    conversation: string,
    lastLifeEnded: Promise<unknown>,
    /**
     * Why words an earlier arm held about its jobs end as these take their place; the launch's and
     * the archive's say so in their own words.
     */
    earlierWordsEndBecause?: string,
    /** The level it was last known to hold ({@link planItsWake}). */
    lastKnown?: ScheduleLevel | undefined,
    /**
     * What the newest level in its ledger says it is not started for, where that was read
     * ({@link sayWhatItIsNotStartedFor}).
     */
    itsLedgerSays?: Readonly<Record<string, NotStartedBecause>> | undefined,
  ): void
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  forgetItsWakeUp(conversation: string): void
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind?: MailboxKind,
    /** ⚑ Told where the words wait, and the id they are held under once they are held. */
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    /** ⚑ The id to hold them under, when holding them again must be the same message. */
    id?: string,
    /** Sender and attachment facts when an outbound message is held before starting. */
    left?: WordsForTheNextStart,
  ): void
  itsSavedKeyCannotBeRead(provider: Provider): boolean
  keepScheduleReservation<T>(result: Promise<T>): Promise<T>
  keptStopped(sessionId: string): boolean
  letGoOfItsReservation(conversation: string, reserved?: ScheduleStartReservation): Promise<void>
  limitAccountOf(conversation: string, at: number): string | null
  nameByItsWork(conversation: string): string
  planItsWake(
    conversation: string,
    now: number,
    /** The level it was last known to hold: what is said of its jobs when its plan cannot be. */
    lastKnown?: ScheduleLevel | undefined,
  ): PlannedWake | null
  reserveItsStart(
    conversation: string,
    planned: PlannedWake,
    now: number,
    reserved?: ScheduleStartReservation,
  ): Promise<ScheduleStartReservation | null>
  setItsWakeUpTimer(conversation: string, wakeUp: WakeUp, wait: number): void
  stallWhatItsJobWouldHaveDriven(conversation: string): void
  startable(sessionId: string): Startable | null
  stateMayHaveMoved(conversation: string): void
  theOneInItsPlace(sessionId: string): string
  theResetItWaitsFor(provider: Provider, account?: string | null): number | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  waitForItsKey(conversation: string, wakeUp: WakeUp, provider: Provider, error: unknown): void
  wakeReconciliationRecipient(target: string, stillGoes: () => boolean): Promise<boolean>
  writeWhileNothingRunsIt(sessionId: string, row: TranscriptEvent): boolean
  aWakeUpHoldsATurn(): boolean
  setAWakeUpHoldsATurn(value: boolean): void
  afterALimitResetsMs(): number
  closeDrainTimeoutMs(): number
  heldAtAStop(): Map<string, QueuedMessage[]>
  lastPacedStart(): number
  setLastPacedStart(value: number): void
  launches(): LaunchRegistry
  now(): () => number
  restartWakes(): Promise<void>
  setRestartWakes(value: Promise<void>): void
  scheduleStartAdmissionClosed(): boolean
  slots(): Map<string, SessionSlot>
  startGapMs(): number
  startsInFlight(): Map<string, Promise<string>>
  startsReserved(): Map<string, ScheduleStartReservation>
  wakeUps(): Map<string, WakeUp>
  wakeUpsDue(): Map<string, WakeUp>
  wakingForItsJobs(): Set<string>
  wordsHeld(): Map<string, readonly ToldNotice[]>
}

/**
 * What happens when a wake-up's time comes: taking a turn in the line, starting the conversation,
 * and what is said and let go when it cannot start.
 */
export class WakeUpRuns {
  constructor(
    private readonly readDeps: () => WakeUpRunsDeps,
    private readonly host: WakeUpRunsHost,
  ) {}

  private get deps(): WakeUpRunsDeps {
    return this.readDeps()
  }

  private get aWakeUpHoldsATurn(): boolean {
    return this.host.aWakeUpHoldsATurn()
  }

  private set aWakeUpHoldsATurn(value: boolean) {
    this.host.setAWakeUpHoldsATurn(value)
  }

  private get afterALimitResetsMs(): number {
    return this.host.afterALimitResetsMs()
  }

  private get closeDrainTimeoutMs(): number {
    return this.host.closeDrainTimeoutMs()
  }

  private get heldAtAStop(): Map<string, QueuedMessage[]> {
    return this.host.heldAtAStop()
  }

  private get lastPacedStart(): number {
    return this.host.lastPacedStart()
  }

  private set lastPacedStart(value: number) {
    this.host.setLastPacedStart(value)
  }

  private get launches(): LaunchRegistry {
    return this.host.launches()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get restartWakes(): Promise<void> {
    return this.host.restartWakes()
  }

  private set restartWakes(value: Promise<void>) {
    this.host.setRestartWakes(value)
  }

  private get scheduleStartAdmissionClosed(): boolean {
    return this.host.scheduleStartAdmissionClosed()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get startGapMs(): number {
    return this.host.startGapMs()
  }

  private get startsInFlight(): Map<string, Promise<string>> {
    return this.host.startsInFlight()
  }

  private get startsReserved(): Map<string, ScheduleStartReservation> {
    return this.host.startsReserved()
  }

  private get wakeUps(): Map<string, WakeUp> {
    return this.host.wakeUps()
  }

  private get wakeUpsDue(): Map<string, WakeUp> {
    return this.host.wakeUpsDue()
  }

  private get wakingForItsJobs(): Set<string> {
    return this.host.wakingForItsJobs()
  }

  private get wordsHeld(): Map<string, readonly ToldNotice[]> {
    return this.host.wordsHeld()
  }

  /**
   * ⚑ **A wake-up's timer ran**: not due yet, the clock is read again; due, its start waits its
   * turn ({@link wakeUpsDue}) in the one line every start this app makes by itself waits in
   * ({@link restartWakes}): one at a time, each {@link RESTART_WAKE_GAP_MS} after the one before it
   * ended, so many due together never reach their providers at once. ⛔ It never throws — it runs
   * from a timer.
   */
  itsTimeCame(conversation: string, wakeUp: WakeUp): void {
    wakeUp.timer = null
    if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) return
    const wait = wakeUp.startAt - this.now()
    if (wait > 0) {
      this.host.setItsWakeUpTimer(conversation, wakeUp, wait)
      return
    }
    this.wakeUpsDue.set(conversation, wakeUp)
    this.takeATurnInTheLine()
  }

  /** The wake-up due that goes next: one armed for a time ahead first, then the one due soonest. */
  theNextWakeUpDue(): [string, WakeUp] | undefined {
    return [...this.wakeUpsDue].sort(
      ([, a], [, b]) => Number(b.forATimeAhead) - Number(a.forATimeAhead) || a.startAt - b.startAt,
    )[0]
  }

  /**
   * ⚑ **One turn in the line for the wake-ups due**, taken while any waits and none holds one: at
   * its turn, after the gap, the one that goes is one armed for a time ahead before one due at
   * once — a run is kept on time though a launch made many starts due — and then the one due
   * soonest. ⚑ Starts due at once are spaced wider ({@link AT_ONCE_START_GAPS}): a launch can owe
   * one to every stopped conversation that holds a job. ⛔ It never throws.
   */
  takeATurnInTheLine(): void {
    if (this.aWakeUpHoldsATurn || this.wakeUpsDue.size === 0) return
    this.aWakeUpHoldsATurn = true
    this.restartWakes = this.restartWakes
      .then(async () => {
        // ⚑ The gap is between starts: the first in the line goes at once. ⚑ One due at once waits
        // out {@link AT_ONCE_START_GAPS} gaps, and is looked at again after each: one armed for a
        // time ahead that came due meanwhile goes before it.
        let next = this.theNextWakeUpDue()
        while (next !== undefined) {
          const gaps = next[1].forATimeAhead ? 1 : AT_ONCE_START_GAPS
          const wait = this.lastPacedStart + gaps * this.startGapMs - performance.now()
          if (wait <= 0) break
          const pause = Math.min(wait, this.startGapMs)
          await new Promise<void>((resolve) => {
            const gap = setTimeout(resolve, pause)
            gap.unref?.()
          })
          next = this.theNextWakeUpDue()
        }
        if (next === undefined) return
        const [conversation, wakeUp] = next
        this.wakeUpsDue.delete(conversation)
        if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) return
        await this.wakeItUp(conversation, wakeUp)
        this.lastPacedStart = performance.now()
      })
      .catch((error: unknown) => {
        console.warn(
          `runtime host could not start a conversation for its scheduled jobs: ${errorMessage(error)}`,
        )
      })
      .finally(() => {
        this.aWakeUpHoldsATurn = false
        this.takeATurnInTheLine()
      })
  }

  /**
   * 🔴 **D-029 · a wake-up's turn in the line came: start the conversation, if it still needs it** —
   * through D-017's one start ({@link ensureRunning}), with no message and no window, claimable
   * (R5), on the model as recorded. ⚑ Its provider resumes the session and restores its own jobs.
   *
   *  - ⛔ **its jobs cannot be planned now** — no start is made on what was read before: it counts
   *    as a start that failed, and is tried again;
   *  - ⛔ **the start cannot be kept as made before it is made** ({@link reserveItsStart}) — no
   *    start is made that the next launch could not know of: it counts as a start that failed, and
   *    is tried again; ⚑ and a start that fails after it was kept is put back
   *    ({@link letGoOfItsReservation});
   *  - ⚑ **its plan asks no start any more** — a job cancelled, or its start made, while it waited:
   *    the wake-up goes;
   *  - ⚑ **its plan asks only for a later start** — its timer ran late, and the run it was armed
   *    for has gone: it is armed again, for that start;
   *  - ⚑ **running, or starting** — it holds its own jobs: that start takes the wake-up
   *    ({@link register}) and its stop arms the next; looked at again, in case that start fails;
   *  - ⛔ **replaced, or no longer one a delivery can start** — the wake-up goes;
   *  - ⚠️ **its last life's provider not gone** — waited for as long as a close drains, and no longer:
   *    a start it still refuses fails, and is tried again;
   *  - ⚠️ **a start that fails** — {@link itsStartFailed}.
   *
   * ⛔ **It never throws** — it runs from the line. ⛔ A wake-up a later arm or a start replaced says
   * nothing, and neither does any once a quit has begun.
   */
  async wakeItUp(conversation: string, wakeUp: WakeUp): Promise<void> {
    if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) return
    try {
      if (this.slots.has(conversation) || this.startsInFlight.has(conversation)) {
        this.host.setItsWakeUpTimer(conversation, wakeUp, WAKE_CHECK_MS)
        return
      }
      const startable = this.host.startable(conversation)
      if (startable === null) {
        this.host.forgetItsWakeUp(conversation)
        this.host.stateMayHaveMoved(conversation)
        return
      }
      // 🔴 **F074 — at its provider's usage limit, the wake-up waits for the reset.**
      const until = this.host.theResetItWaitsFor(
        startable.provider,
        this.host.limitAccountOf(conversation, this.now()),
      )
      if (until !== null) {
        this.host.setItsWakeUpTimer(
          conversation,
          wakeUp,
          until - this.now() + this.afterALimitResetsMs,
        )
        return
      }
      // ⛔ A saved key a start already could not read is not read again for a start of this app's
      // own: it waits for the key to change ({@link waitForItsKey}).
      if (this.host.itsSavedKeyCannotBeRead(startable.provider)) {
        this.host.waitForItsKey(conversation, wakeUp, startable.provider, null)
        return
      }
      // ⚠️ The launch registry refuses the id until its last life's provider has gone.
      await settledWithin(wakeUp.lastLifeEnded, this.closeDrainTimeoutMs)
      if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) return
      if (this.slots.has(conversation) || this.startsInFlight.has(conversation)) {
        this.host.setItsWakeUpTimer(conversation, wakeUp, WAKE_CHECK_MS)
        return
      }
      // ⚑ Planned again now: what it waited for may have been cancelled, or told, meanwhile.
      const now = this.now()
      const planned = this.host.planItsWake(conversation, now)
      // ⛔ No plan, no start of this app's own: what it was armed for may be gone. Tried again.
      if (planned === null) throw new Error('its scheduled jobs could not be planned')
      if (planned.startAt === null) {
        this.host.forgetItsWakeUp(conversation)
        this.host.stateMayHaveMoved(conversation)
        return
      }
      // ⚑ Its timer ran late, and the start its plan asks for now is a later one: armed for that.
      if (planned.startAt > now) {
        this.host.armItsWakeUp(conversation, wakeUp.lastLifeEnded, undefined, wakeUp.level)
        this.host.stateMayHaveMoved(conversation)
        return
      }
      wakeUp.admission = planned.admission
      wakeUp.runs = planned.runs
      try {
        const start = await this.host.keepScheduleReservation(
          this.host.reserveItsStart(conversation, planned, now).then(async (acquired) => {
            if (acquired === null) return
            let stillOwed: boolean
            try {
              stillOwed =
                !this.scheduleStartAdmissionClosed &&
                this.wakeUps.get(conversation) === wakeUp &&
                !this.host.keptStopped(conversation) &&
                this.host.startable(conversation) !== null &&
                !this.startsInFlight.has(conversation)
            } catch (error) {
              await this.host.letGoOfItsReservation(conversation, acquired)
              throw error
            }
            if (!stillOwed) {
              await this.host.letGoOfItsReservation(conversation, acquired)
              if (
                !this.scheduleStartAdmissionClosed &&
                this.wakeUps.get(conversation) === wakeUp &&
                !this.host.keptStopped(conversation)
              )
                this.host.setItsWakeUpTimer(conversation, wakeUp, WAKE_CHECK_MS)
              return
            }
            this.startsReserved.set(conversation, acquired)
            console.info(`runtime host: starting ${conversation} for its scheduled jobs`)
            this.wakingForItsJobs.add(conversation)
            // Pass the provider promise out without making it part of the reservation completion.
            return { running: this.host.ensureRunning(conversation, null) }
          }),
        )
        if (start !== undefined) await start.running
      } finally {
        this.wakingForItsJobs.delete(conversation)
      }
    } catch (error) {
      if (!this.scheduleStartAdmissionClosed)
        await this.host.keepScheduleReservation(this.host.letGoOfItsReservation(conversation))
      this.itsStartFailed(conversation, wakeUp, error)
    }
  }

  /**
   * 🔴 **D-029 · a wake-up's start failed** — R1's *started in time* still holds, so the word and the
   * timer stay together:
   *
   *  - **it can never be reopened** — the wake-up goes, and so do the words it held
   *    ({@link letGoOfItsMissedJobs});
   *  - ⚑ **nothing scheduled is left** — the wake-up goes: what it was told waits in its ledger for
   *    its next start;
   *  - ⛔ **its provider's saved key could not be read** — it waits for that key to change, with no
   *    timer ({@link waitForItsKey});
   *  - ⚑ **otherwise it is tried again**, {@link WAKE_CHECK_MS} on, twice as long after each failure,
   *    up to {@link WAKE_RETRY_MAX_MS}; ⚑ that start judges its jobs again, so one that passed
   *    meanwhile is told, never promised ({@link judgeItsWakeUpAgain}).
   *
   * ⛔ A wake-up a later arm or a start replaced, and any once a quit has begun, is only warned about.
   */
  itsStartFailed(conversation: string, wakeUp: WakeUp, error: unknown): void {
    if (this.scheduleStartAdmissionClosed || this.wakeUps.get(conversation) !== wakeUp) {
      console.warn(
        `runtime host could not start ${conversation} for its scheduled jobs: ${errorMessage(error)}`,
      )
      return
    }
    if (itCanNeverBeReopened(error)) {
      console.warn(
        `runtime host: ${conversation} can never be reopened, so nothing starts it for its ` +
          `scheduled jobs: ${errorMessage(error)}`,
      )
      this.host.forgetItsWakeUp(conversation)
      const missing = theProviderLostIt(error)
      const endedANotice = this.letGoOfItsMissedJobs(
        conversation,
        missing ? IT_COULD_NOT_WAKE : ITS_JOB_MESSAGES_WERE_NOT_DELIVERED,
      )
      if (missing && !endedANotice) this.recordItsMissingSessionWake(conversation)
      this.wordsHeld.delete(conversation)
      this.host.stallWhatItsJobWouldHaveDriven(conversation)
      this.host.stateMayHaveMoved(conversation)
      return
    }
    if (!scheduleHeld(wakeUp.level)) {
      console.warn(
        `runtime host could not start ${conversation} to tell it of its scheduled jobs — the ` +
          `words go at its next start: ${errorMessage(error)}`,
      )
      this.host.forgetItsWakeUp(conversation)
      this.host.stateMayHaveMoved(conversation)
      return
    }
    // Refused because its saved key can't be used: it waits for the key to be saved again, removed
    // or moved, rather than failing again on a timer.
    const provider = this.host.startable(conversation)?.provider
    if (provider !== undefined && this.host.itsSavedKeyCannotBeRead(provider)) {
      this.host.waitForItsKey(conversation, wakeUp, provider, error)
      return
    }
    wakeUp.failed += 1
    const wait = Math.min(WAKE_CHECK_MS * 2 ** (wakeUp.failed - 1), WAKE_RETRY_MAX_MS)
    wakeUp.startAt = this.now() + wait
    console.warn(
      `runtime host could not start ${conversation} for its scheduled jobs, and tries again in ` +
        `${wait}ms: ${errorMessage(error)}`,
    )
    this.host.setItsWakeUpTimer(conversation, wakeUp, wait)
  }

  /**
   * ⚑ **D-029 · the words a start would have told it of its jobs, ended** — for a conversation that
   * can never be reopened: no start will send them, and no recorded stand-in scheduled those jobs
   * ({@link handWhatItHeldTo}); and at a launch that tells its jobs
   * again ({@link armItsWakeUp}). ⚑ Each is ended in its ledger, `abandoned`, with the sentence that
   * says why. ⛔ **It never throws** — a warn is the trace, and what it could not read stays held.
   */
  letGoOfItsMissedJobs(
    conversation: string,
    why: string,
    notice: AppNotice = 'a-scheduled-job-that-will-not-run',
  ): boolean {
    let open: readonly WaitingMessage[]
    try {
      open = this.deps.store.messagesWaitingIn(conversation)
    } catch (error) {
      console.warn(
        `runtime host could not read what waited for ${conversation}: ${errorMessage(error)}`,
      )
      return false
    }
    const ended = new Set<string>()
    for (const row of open) {
      if (row.authorship.appNotice !== notice) continue
      this.host.appendIntoItsLedger(conversation, {
        type: 'message_unqueued',
        messageId: row.messageId,
        reason: 'abandoned',
        detail: why,
        text: row.text,
        ...row.authorship,
      })
      ended.add(row.messageId)
    }
    if (ended.size === 0) return false
    const left = (this.heldAtAStop.get(conversation) ?? []).filter((one) => !ended.has(one.id))
    if (left.length > 0) this.heldAtAStop.set(conversation, left)
    else this.heldAtAStop.delete(conversation)
    this.host.theWorldMoved('work')
    return true
  }

  tellGiverOfItsUnstartedBrief(
    holder: string,
    brief: Pick<WaitingMessage, 'kind' | 'piece' | 'rebrief'>,
    briefId: string,
    failure:
      'missing-session' | 'handoff-unconfirmed' | 'start-unconfirmed' | 'restart-unconfirmed',
  ): void {
    if (this.launches.closed || brief.kind !== 'work' || brief.rebrief === true) return
    const pieceId = brief.piece
    if (pieceId === undefined) return
    const noticeId = `give-start-${briefId}`
    const appNotice = 'a-given-brief-could-not-start'
    try {
      const given = this.deps.store.workById(pieceId)
      if (given === null || given.owner !== holder || given.givenBy === null) return
      const target = this.host.theOneInItsPlace(given.givenBy)
      const name = this.host.nameByItsWork(holder)
      const subject = `task ${given.label} in ${name}`
      const unconfirmed = `Startup or brief delivery is still unconfirmed for ${subject}.`
      const text = {
        'missing-session': `Task ${given.label} in ${name} could not start because its provider session file is missing. To continue, give the work to a new conversation and point it at the original record.`,
        'handoff-unconfirmed': `The provider did not confirm receiving the brief for ${subject}. Check that conversation before giving the work again.`,
        'start-unconfirmed': unconfirmed,
        'restart-unconfirmed': `${unconfirmed} The app cannot tell whether the earlier Give result reached you.`,
      }[failure]
      this.host.holdUntilItStarts(
        target,
        text,
        { appNotice, aboutPiece: { piece: pieceId, label: given.label } },
        'notice',
        (where) => {
          if (where === 'its-ledger')
            void this.host.wakeReconciliationRecipient(
              target,
              () =>
                this.givenBriefNoticeStillGoes(pieceId, noticeId) &&
                this.deps.store.queuedPromptProgress(target, noticeId, appNotice) === 'pending',
            )
        },
        noticeId,
      )
    } catch (error) {
      console.warn(`runtime host could not tell the giver of ${pieceId}: ${errorMessage(error)}`)
    }
  }

  givenBriefNoticeStillGoes(pieceId: string, noticeId: string): boolean {
    const given = this.deps.store.workById(pieceId)
    if (given === null) return false
    const piece = this.deps.store.piecesOwnedBy(given.owner).find((one) => one.piece === pieceId)
    return (
      piece !== undefined &&
      TASK_IS_OPEN[piece.state] &&
      piece.messageId !== null &&
      noticeId === `give-start-${piece.messageId}` &&
      !piece.briefHandedOver &&
      piece.statusLine?.waiting !== true
    )
  }

  recordItsMissingSessionWake(conversation: string): void {
    this.host.writeWhileNothingRunsIt(conversation, {
      type: 'error',
      message: IT_COULD_NOT_WAKE,
      fatal: false,
    })
  }

  /**
   * 🔴 **D-029 · R4 — a life started from its wake-up's level holds those jobs until its provider
   * states its own** ({@link register}) — and one its provider did not restore never fires, so no
   * turn ends to restate it. ⚑ **So once the time this app reads for the last of them has gone by,
   * and its provider has still stated nothing, the life holds none of them** ({@link heldUntil}),
   * and D-018 may count again. ⚠️ **A rule about how long this app keeps a life up on its own
   * reading, and no proof the jobs are gone**: a job its provider did bring back and has not run
   * yet may be stopped with the life. ⚠️ This writes no row and says nothing of the jobs: the
   * ledger still lists them, and the next stop plans them again. ⚠️ A fired job whose turn is
   * still running loses nothing: that turn's end restates the level. ⛔ Anything its provider
   * said of its jobs since ({@link HostedSession.providerSpokeOfItsJobs}), a life that ended or is
   * on its way out, and a quit end the watch; ⚑ the zone moving does not. ⚑ The clock is read again
   * every {@link WAKE_CHECK_MS} at most.
   */
  letGoOfJobsItNeverRestored(session: HostedSession, until: number): void {
    const timer = setTimeout(
      () => {
        const slot = this.slots.get(session.id)
        if (this.launches.closed || slot?.session !== session || onItsWayOut(slot)) return
        if (session.providerSpokeOfItsJobs) return
        if (until > this.now()) {
          this.letGoOfJobsItNeverRestored(session, until)
          return
        }
        console.info(
          `runtime host: ${session.id}'s provider has said nothing of the jobs it was started for ` +
            'since they were due — it holds none of them now',
        )
        session.scheduled = NOTHING_SCHEDULED
        this.host.stateMayHaveMoved(session.id)
      },
      Math.min(Math.max(until - this.now(), 0), WAKE_CHECK_MS),
    )
    // ⛔ Never the reason this process stays alive ({@link countTheIdleMinutes}' idiom).
    if (typeof timer.unref === 'function') timer.unref()
  }

  /**
   * 🔴 **A conversation that stopped, or was replaced, moved the work it HOLDS** — announced `work`
   * by its ending (`689`, from `673` F-7) — the turn its stop interrupted and a handover it cut — and
   * by its replacement (`replaced_by`, D-017 · R10). ⚑ **D-033 · the pump's own read says a turn's
   * move as it lands** ({@link sayWhenItsWorkMoved}), so this may say it again; it stays for what no
   * row of the pump's follows — a stream that failed, a handover a stop cut. ⚑ A start moves no
   * piece (D-016c), so it announces none.
   *
   * ⚑ **Only for a conversation holding OPEN work**: an act that moves no work announces none, and
   * an answered or taken-back piece reads the same whether its owner is running or not. ⛔ A root is
   * not held work here (D-016 · R1): its state is its conversation's, which the window reads anyway.
   *
   * ⚠️ **A read that fails announces anyway** (`673`'s review, round two): over-announcing costs a
   * window one re-read, and a throw would escape a teardown that still has to release its launch
   * (`launches.finish`, the line after it).
   */
  announceTheWorkItHolds(sessionId: string): void {
    let itHoldsWork = true
    try {
      itHoldsWork = this.deps.store.openPiecesOf(sessionId).length > 0
    } catch (error) {
      console.warn(`runtime host could not read ${sessionId}'s work: ${errorMessage(error)}`)
    }
    if (itHoldsWork) this.host.theWorldMoved('work')
  }
}
