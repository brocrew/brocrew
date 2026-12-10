import { errorMessage } from '@brobot2/runtime/wire-values'
import type { LaunchRegistry } from '../launch-registry'
import {
  SchedulePlanning,
  WAKE_LEAD_MS,
  type OwedToItsJobs,
  type PlannedWake,
} from './schedule-planning'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { FactsAQueueCarries } from '../message-records'
import {
  dealtWith,
  scheduleNoticesText,
  type NoticeAboutAJob,
  type WordOwed,
} from '../schedule-notices'
import type { NotStartedBecause } from '@brobot2/runtime'
import { type RuntimeEventMessage } from '../../../shared/runtime-ipc'
import type { MailboxKind } from '../../../shared/conversation-events'
import { type AppNotice } from '../../../shared/app-notice'
import { scheduleHeld } from '../../../shared/agent-state'
import type { ScheduleLevel } from '../../../shared/agent-state-contracts'
import { type CalendarSource } from '../../../shared/schedule-wake'
import { type ReceiptSchedulePlan } from '../../../shared/schedule-receipts'
import type { ToldNotice } from '../../schedule-attempts-file'
import {
  createScheduleAttemptsOwner,
  type ScheduleStartReservation,
} from '../schedule-attempts-owner'
import { isScheduleEvidence, heldUntil, ScheduleEvidence } from '../schedule-evidence'
import { type WhereHeldWordsWait, type Startable } from './deliveries'
import { type WordsForTheNextStart, type HostedSession } from './hosted-session'
import {
  type ScheduleLevelsAtTheLaunch,
  WAKE_BRIEF_HOLD_MS,
  WAKE_CHECK_MS,
  NEWER_WORDS_ABOUT_ITS_JOBS,
  NEWER_WORDS_ABOUT_ITS_JOBS_NOW,
  type WakeUp,
} from './wakes-and-restarts'
import { type SessionSlot } from './session-slot'
import type { ServiceStarts } from './service-starts'

type WakeUpArmingDeps = Pick<RuntimeHostDeps, 'statesMoved' | 'store'>

/** What WakeUpArming reaches in RuntimeHost, each read only when called. */
interface WakeUpArmingHost {
  aWindowSeesIt(session: HostedSession): boolean
  emit(session: HostedSession, message: RuntimeEventMessage): void
  forgetItsWakeUp(conversation: string): void
  holdUntilItStarts(
    sessionId: string,
    text: string,
    facts: FactsAQueueCarries,
    kind?: MailboxKind,
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    id?: string,
    /** Sender and attachment facts when an outbound message is held before starting. */
    left?: WordsForTheNextStart,
  ): void
  itsCalendar(): CalendarSource
  itsEvidence(conversation: string): ScheduleEvidence
  itsTimeCame(conversation: string, wakeUp: WakeUp): void
  keepItsAttempts(conversation: string, saved: Promise<void>): Promise<void>
  keepScheduleReservation<T>(result: Promise<T>): Promise<T>
  keptStopped(sessionId: string): boolean
  letGoOfItsMissedJobs(conversation: string, why: string, notice?: AppNotice): boolean
  letGoOfItsReservation(conversation: string, reserved?: ScheduleStartReservation): Promise<void>
  planItsWake(
    conversation: string,
    now: number,
    lastKnown?: ScheduleLevel | undefined,
  ): PlannedWake | null
  reserveItsStart: ServiceStarts['reserveItsStart']
  sayWhatIsScheduled(
    session: HostedSession,
    at: number,
    stated: ScheduleLevel | null,
  ): RuntimeEventMessage | null
  sayWhatItIsNotStartedFor(
    conversation: string,
    level: ScheduleLevel,
    now: number,
    itsLedgerSays?: Readonly<Record<string, NotStartedBecause>> | undefined,
  ): void
  startable(sessionId: string): Startable | null
  stateMayHaveMoved(conversation: string): void
  warnOfWakeRejudgmentFailure(conversation: string, error: unknown): void
  launches(): LaunchRegistry
  now(): () => number
  scheduleAttemptBook(): ReturnType<typeof createScheduleAttemptsOwner>
  scheduleEvidence(): Map<string, ScheduleEvidence>
  schedulePlanning(): SchedulePlanning
  scheduleStartAdmissionClosed(): boolean
  slots(): Map<string, SessionSlot>
  startsReserved(): Map<string, ScheduleStartReservation>
  wakeUps(): Map<string, WakeUp>
  wordsHeld(): Map<string, readonly ToldNotice[]>
}

/**
 * Planning and arming the wake-ups for the jobs a stopped conversation scheduled, and judging them
 * again when what they stand on changes.
 */
export class WakeUpArming {
  constructor(
    private readonly readDeps: () => WakeUpArmingDeps,
    private readonly host: WakeUpArmingHost,
  ) {}

  private get deps(): WakeUpArmingDeps {
    return this.readDeps()
  }

  private get launches(): LaunchRegistry {
    return this.host.launches()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get scheduleAttemptBook(): ReturnType<typeof createScheduleAttemptsOwner> {
    return this.host.scheduleAttemptBook()
  }

  private get scheduleEvidence(): Map<string, ScheduleEvidence> {
    return this.host.scheduleEvidence()
  }

  private get schedulePlanning(): SchedulePlanning {
    return this.host.schedulePlanning()
  }

  private get scheduleStartAdmissionClosed(): boolean {
    return this.host.scheduleStartAdmissionClosed()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get startsReserved(): Map<string, ScheduleStartReservation> {
    return this.host.startsReserved()
  }

  private get wakeUps(): Map<string, WakeUp> {
    return this.host.wakeUps()
  }

  private get wordsHeld(): Map<string, readonly ToldNotice[]> {
    return this.host.wordsHeld()
  }

  aScheduleRowWasKept(
    conversation: string,
    ordinal: number,
    event: { readonly type: string },
    at: number,
  ): void {
    const evidence = this.scheduleEvidence.get(conversation)
    if (evidence === undefined || !isScheduleEvidence(event.type, event)) return
    evidence.add({ ordinal, at, rowType: event.type, payload: event })
  }

  theLevelItPlans(
    conversation: string,
    plan: ReceiptSchedulePlan,
    now: number,
    /**
     * For a stopped conversation, the run each of its repeating jobs is next started for, by job
     * id; `undefined` for one no start is owed for, which then has no time.
     */
    itsRuns: ReadonlyMap<string, number | undefined> = new Map(),
    /** The jobs this app does not start the conversation for, by job id, and why. */
    notStarted: ReadonlyMap<string, NotStartedBecause> = new Map(),
  ): ScheduleLevel {
    return this.schedulePlanning.theLevelItPlans(conversation, plan, now, itsRuns, notStarted)
  }

  planItsWake(
    conversation: string,
    now: number,
    lastKnown: ScheduleLevel | undefined = this.wakeUps.get(conversation)?.level,
  ): PlannedWake | null {
    return this.schedulePlanning.planItsWake(conversation, now, lastKnown)
  }

  whatItsJobsAreOwed(conversation: string, plan: ReceiptSchedulePlan, now: number): OwedToItsJobs {
    return this.schedulePlanning.whatItsJobsAreOwed(conversation, plan, now)
  }

  armTheWakeUpsTheLedgerHolds(
    elsewhere: ReadonlySet<string>,
    levels: ScheduleLevelsAtTheLaunch | null,
  ): void {
    if (levels === null) return
    for (const { conversation } of levels) {
      if (elsewhere.has(conversation)) continue
      try {
        const current = this.deps.store.newestScheduleLevel(conversation)
        if (current === null) continue
        this.armItsWakeUp(
          conversation,
          Promise.resolve(),
          NEWER_WORDS_ABOUT_ITS_JOBS,
          current.level,
          current.notStartedSaid ?? {},
        )
      } catch (error) {
        console.warn(`runtime host could not arm ${conversation}'s wake-up: ${errorMessage(error)}`)
      }
    }
  }

  placeTheWakeUpsAgain(): void {
    const now = this.now()
    for (const [conversation, wakeUp] of [...this.wakeUps]) {
      if (wakeUp.failed === 0 && wakeUp.startAt > now) {
        try {
          this.armItsWakeUp(conversation, wakeUp.lastLifeEnded)
        } catch (error) {
          console.warn(
            `runtime host could not arm ${conversation}'s wake-up: ${errorMessage(error)}`,
          )
        }
      }
      this.host.stateMayHaveMoved(conversation)
    }
    for (const [conversation, slot] of this.slots) {
      const session = slot.session
      if (session === null || session === undefined || !scheduleHeld(session.scheduled)) continue
      try {
        const said = this.host.sayWhatIsScheduled(session, now, null)
        if (said !== null && this.host.aWindowSeesIt(session)) this.host.emit(session, said)
      } catch (error) {
        console.warn(
          `runtime host could not read ${conversation}'s jobs in the new zone: ${errorMessage(error)}`,
        )
      }
      this.host.stateMayHaveMoved(conversation)
    }
  }

  armItsWakeUpAtItsStop(session: HostedSession): void {
    if (this.launches.closed) return
    if (!scheduleHeld(session.scheduled) && !this.scheduleEvidence.has(session.id)) return
    try {
      this.armItsWakeUp(
        session.id,
        Promise.resolve(session.terminated),
        undefined,
        session.scheduled,
      )
    } catch (error) {
      console.warn(`runtime host could not arm ${session.id}'s wake-up: ${errorMessage(error)}`)
    }
  }

  armItsWakeUp(
    conversation: string,
    lastLifeEnded: Promise<unknown>,
    /**
     * Why words an earlier arm held about its jobs end as these take their place; the launch's and
     * the archive's say so in their own words.
     */
    earlierWordsEndBecause: string = NEWER_WORDS_ABOUT_ITS_JOBS_NOW,
    lastKnown: ScheduleLevel | undefined = this.wakeUps.get(conversation)?.level,
    itsLedgerSays: Readonly<Record<string, NotStartedBecause>> | undefined = undefined,
  ): void {
    this.host.forgetItsWakeUp(conversation)
    if (this.deps.statesMoved === undefined || this.launches.closed) return
    // An archived conversation's schedule doesn't wake it.
    if (this.host.keptStopped(conversation)) return
    if (this.host.startable(conversation) === null) return
    const now = this.now()
    const planned = this.host.planItsWake(conversation, now, lastKnown)
    if (planned === null) return
    const { plan, admission, runs, words, startAt, level } = planned
    this.tellItOfItsJobs(conversation, words, now, earlierWordsEndBecause)
    if (words.length > 0) {
      this.wordsHeld.set(
        conversation,
        words.map((word) => dealtWith(word, true)),
      )
    }
    this.host.sayWhatItIsNotStartedFor(conversation, level, now, itsLedgerSays)
    if (startAt === null) return
    const wakeUp: WakeUp = {
      level,
      admission,
      runs,
      holdFor: heldUntil(plan, this.host.itsCalendar(), now, WAKE_LEAD_MS, WAKE_BRIEF_HOLD_MS),
      startAt,
      forATimeAhead: startAt > now,
      failed: 0,
      waitingForItsKey: null,
      timer: null,
      lastLifeEnded,
    }
    this.wakeUps.set(conversation, wakeUp)
    this.setItsWakeUpTimer(conversation, wakeUp, startAt - now)
  }

  tellItOfItsJobs(
    conversation: string,
    words: readonly WordOwed[],
    now: number,
    /** Why the words an earlier plan held end first; `null` leaves them, and these are added. */
    earlierWordsEndBecause: string | null,
  ): void {
    if (words.length === 0) return
    const evidence = this.host.itsEvidence(conversation)
    const about = words.map((word): NoticeAboutAJob => {
      const prompt =
        word.prompt ?? (word.job === undefined ? undefined : evidence.askedBy(word.job).prompt)
      return { reason: word.reason, dueAt: word.dueAt, ...(prompt === undefined ? {} : { prompt }) }
    })
    const text = scheduleNoticesText(about, now)
    if (this.holdsTheseWordsOfItsJobs(conversation, text)) return
    if (earlierWordsEndBecause !== null) {
      this.host.letGoOfItsMissedJobs(conversation, earlierWordsEndBecause)
    }
    this.host.holdUntilItStarts(conversation, text, {
      appNotice: 'a-scheduled-job-that-will-not-run',
    })
  }

  holdsTheseWordsOfItsJobs(conversation: string, text: string): boolean {
    try {
      return this.deps.store
        .messagesWaitingIn(conversation)
        .some(
          (row) =>
            row.authorship.appNotice === 'a-scheduled-job-that-will-not-run' && row.text === text,
        )
    } catch (error) {
      console.warn(
        `runtime host could not read what waited for ${conversation}: ${errorMessage(error)}`,
      )
      return false
    }
  }

  judgeItsWakeUpAgain(conversation: string): boolean | Promise<boolean> {
    if (this.scheduleStartAdmissionClosed) return false
    const wakeUp = this.wakeUps.get(conversation)
    if (wakeUp === undefined) return true
    try {
      const now = this.now()
      const planned = this.host.planItsWake(conversation, now)
      if (planned === null) return false
      const held = this.wordsHeld.get(conversation) ?? []
      const heldIds = new Set(held.map((one) => one.id))
      const fresh = planned.words.filter((one) => !heldIds.has(one.id))
      this.tellItOfItsJobs(conversation, fresh, now, null)
      if (fresh.length > 0) {
        this.wordsHeld.set(conversation, [...held, ...fresh.map((word) => dealtWith(word, true))])
      }
      wakeUp.level = planned.level
      wakeUp.admission = planned.admission
      wakeUp.runs = planned.runs
      wakeUp.holdFor = heldUntil(
        planned.plan,
        this.host.itsCalendar(),
        now,
        WAKE_LEAD_MS,
        WAKE_BRIEF_HOLD_MS,
      )
      const asksNow = planned.startAt !== null && planned.startAt <= now
      const reserved = this.startsReserved.get(conversation)
      if (asksNow && reserved !== undefined) {
        return this.host.keepScheduleReservation(
          this.host.reserveItsStart(conversation, planned, now, reserved).then(
            async (renewed) => {
              if (renewed === null) return false
              if (
                this.scheduleStartAdmissionClosed ||
                this.wakeUps.get(conversation) !== wakeUp ||
                this.startsReserved.get(conversation) !== reserved
              ) {
                await this.host.letGoOfItsReservation(conversation, renewed)
                return false
              }
              this.startsReserved.set(conversation, renewed)
              return true
            },
            (error: unknown) => {
              this.host.warnOfWakeRejudgmentFailure(conversation, error)
              return false
            },
          ),
        )
      }
      return asksNow
    } catch (error) {
      this.host.warnOfWakeRejudgmentFailure(conversation, error)
      return false
    }
  }

  itsStartWasMade(conversation: string, wakeUp: WakeUp | undefined): void {
    try {
      const reserved = this.startsReserved.delete(conversation)
      if (wakeUp === undefined || reserved) return
      const now = this.now()
      void this.host.keepItsAttempts(
        conversation,
        this.scheduleAttemptBook.recordExternalStart(
          conversation,
          wakeUp.admission,
          wakeUp.runs,
          now,
        ),
      )
    } catch (error) {
      console.warn(
        `runtime host could not note ${conversation}'s start for its jobs: ${errorMessage(error)}`,
      )
    }
  }

  async theWordsAboutItsJobsWereSent(conversation: string): Promise<void> {
    try {
      const words = this.wordsHeld.get(conversation) ?? []
      this.wordsHeld.delete(conversation)
      if (words.length === 0) return
      return this.host.keepItsAttempts(
        conversation,
        this.scheduleAttemptBook.recordTold(conversation, words, this.now()),
      )
    } catch (error) {
      console.warn(
        `runtime host could not note that ${conversation} was told of its jobs: ${errorMessage(error)}`,
      )
    }
  }

  setItsWakeUpTimer(conversation: string, wakeUp: WakeUp, wait: number): void {
    const timer = setTimeout(
      () => this.host.itsTimeCame(conversation, wakeUp),
      Math.min(Math.max(wait, 0), WAKE_CHECK_MS),
    )
    if (typeof timer.unref === 'function') timer.unref()
    wakeUp.timer = timer
  }
}
