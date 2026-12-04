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
    /** ⚑ Told where the words wait, and the id they are held under once they are held. */
    kept?: (where: WhereHeldWordsWait, id?: string) => void,
    /** ⚑ The id to hold them under, when holding them again must be the same message. */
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
    /** The level it was last known to hold: what is said of its jobs when its plan cannot be. */
    lastKnown?: ScheduleLevel | undefined,
  ): PlannedWake | null
  reserveItsStart(
    conversation: string,
    planned: PlannedWake,
    now: number,
    reserved?: ScheduleStartReservation,
  ): Promise<ScheduleStartReservation | null>
  sayWhatIsScheduled(
    session: HostedSession,
    at: number,
    /** The level the row just written stated, when it was its provider's own. */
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

  /**
   * A row was written into a conversation's ledger: its evidence, if one is held, takes it. ⚑ One
   * not held is built from the ledger when it is next asked for, this row included.
   */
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
    /** The level it was last known to hold: what is said of its jobs when its plan cannot be. */
    lastKnown: ScheduleLevel | undefined = this.wakeUps.get(conversation)?.level,
  ): PlannedWake | null {
    return this.schedulePlanning.planItsWake(conversation, now, lastKnown)
  }

  whatItsJobsAreOwed(conversation: string, plan: ReceiptSchedulePlan, now: number): OwedToItsJobs {
    return this.schedulePlanning.whatItsJobsAreOwed(conversation, plan, now)
  }

  /**
   * 🔴 **D-029 · R1 — the launch's wake-ups**: one for each stopped conversation whose newest level
   * in the ledger holds a job (`SessionStore.newestScheduleLevels`). ⛔ Not one another live host
   * runs. ⚑ A read that fails arms none, and says so; one conversation that cannot be armed costs
   * its own wake-up (R8). ⚠️ Arming one marks nothing: at launch a window's list read derives each
   * state afresh.
   */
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

  /**
   * 🔴 **D-031 · the Mac's time zone moved, so every wake-up waiting for a job's time is planned
   * again** — a job's time is placed on the calendar it was made under, and a stopped
   * conversation's next start runs a fresh provider, which reads the zone at that moment. ⛔ **Not
   * one whose start is already owed** — its time come, or its start failed and is tried again: that
   * start is owed in any zone, and plans its jobs again as it begins ({@link judgeItsWakeUpAgain}).
   * ⚑ Each is marked, and every running conversation that holds jobs has them read again on the new
   * calendar, so the time its state says is the new zone's. ⛔ **It never throws** — main's watch on
   * the zone calls it.
   */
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
      // ⚑ A running conversation's jobs are read again on the new calendar, and the level it holds
      // says their new times.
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

  /**
   * 🔴 **D-029 · R1 · R4 — a stop takes its jobs with it, so it arms their wake-up**, from what its
   * ledger holds, to start once its provider has gone ({@link HostedSession.terminated}).
   * ⛔ **No loop**: a start already made for a job is not made again while nothing about the job
   * changed ({@link planItsWake}), so a life woken for its jobs that stops before its provider
   * stated any level is not woken for them again. ⛔ Nor during a quit: the next launch reads the
   * ledger. ⛔ **It never throws** — it runs inside the teardown.
   */
  armItsWakeUpAtItsStop(session: HostedSession): void {
    if (this.launches.closed) return
    // ⚑ One that holds no job may still have a word owed of one a start did not bring back; one
    // nothing was ever planned for has neither.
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

  /**
   * 🔴 **D-029 · a stopped conversation that holds jobs gets its wake-up** (R1) — at launch
   * ({@link armTheWakeUpsTheLedgerHolds}) and at every stop ({@link armItsWakeUpAtItsStop}); any
   * earlier one goes.
   *
   * ⚑ **Its plan decides it** ({@link planItsWake}), from the receipts of its scheduling calls and
   * the levels its provider stated: the jobs the plan lists are the wake-up's level, and its timer
   * starts it in time for the soonest start the plan asks for — just before a job whose time is
   * known, at once for one whose time is not, and never twice for the same unchanged job.
   * ⚑ **R2 — a job whose time passed, or that went, while it was stopped is told, never fired**:
   * the words are held in its LEDGER first ({@link tellItOfItsJobs}) and it is started at once — a
   * start sends them first. ⚑ **A job this app does not start it for is said, never left silent**:
   * to the conversation, in words held for its next start, which this app does not make for them;
   * and on the job's own row of a level written into its ledger
   * ({@link sayWhatItIsNotStartedFor}).
   *
   * ⛔ **No dep, no wake-up** — D-018's rule for its countdown, one act over: a host nobody listens to
   * starts nothing on its own. ⛔ Nor during a quit, nor for a conversation no delivery can start.
   */
  armItsWakeUp(
    conversation: string,
    lastLifeEnded: Promise<unknown>,
    /**
     * Why words an earlier arm held about its jobs end as these take their place; the launch's and
     * the archive's say so in their own words.
     */
    earlierWordsEndBecause: string = NEWER_WORDS_ABOUT_ITS_JOBS_NOW,
    /** The level it was last known to hold ({@link planItsWake}). */
    lastKnown: ScheduleLevel | undefined = this.wakeUps.get(conversation)?.level,
    /**
     * What the newest level in its ledger says it is not started for, where that was read
     * ({@link sayWhatItIsNotStartedFor}).
     */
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
    // ⚑ Kept as told once a start sends them, whoever makes it; none now leaves what was held.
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

  /**
   * ⚑ **D-029 · R2 — what a plan has to tell a conversation of its jobs, held for its next start**
   * ({@link holdUntilItStarts}), one turn from this app ({@link scheduleNoticesText}). ⚑ Words an
   * earlier plan held and no start sent end first, where a reason is given, so it is told once, in
   * words true now. ⚑ Nothing to tell, nothing held, and what was held before stays.
   */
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
    // ⚑ The very words it holds already stay as they are: words no start is made for are owed at
    // every plan until one is, and are held once.
    if (this.holdsTheseWordsOfItsJobs(conversation, text)) return
    if (earlierWordsEndBecause !== null) {
      this.host.letGoOfItsMissedJobs(conversation, earlierWordsEndBecause)
    }
    this.host.holdUntilItStarts(conversation, text, {
      appNotice: 'a-scheduled-job-that-will-not-run',
    })
  }

  /** Whether exactly these words about its jobs wait for its next start. ⛔ It never throws. */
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

  /**
   * 🔴 **D-029 · a stopped conversation's wake-up, planned again as a start begins** — whoever
   * starts it ({@link resumeSession}): its timer may run late (a Mac asleep, a retry, the last life
   * slow to go) and a message or a person may start it first, so a one-shot whose time passed since
   * it was armed is told now, and the level this start is seeded with is the plan's now
   * ({@link register}). ⚑ Answers whether that plan, made now, asks for a start now: a start this
   * app makes by itself goes on only if it does — and is kept as made from this plan
   * ({@link reserveItsStart}) — and anybody else's goes on either way. ⚑ With no
   * wake-up there is nothing to judge, and the answer is yes. ⛔ **It never throws** — a start
   * follows it.
   */
  judgeItsWakeUpAgain(conversation: string): boolean | Promise<boolean> {
    if (this.scheduleStartAdmissionClosed) return false
    const wakeUp = this.wakeUps.get(conversation)
    if (wakeUp === undefined) return true
    try {
      const now = this.now()
      const planned = this.host.planItsWake(conversation, now)
      if (planned === null) return false
      // ⚑ Only what this plan adds is told now: what is already held waits for this start.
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
      // ⛔ A start of this app's own is made on this plan, so what this plan asks of it is what is
      // kept as made: the reservation is written again from it, and a write that fails is no
      // start (it throws, and the answer is no).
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

  /**
   * 🔴 **A start was made for a stopped conversation's jobs: what it was made for is kept**
   * ({@link scheduleAttemptBook}) — the starts its plan asked for whose time had come
   * and the runs of its repeating jobs it was made in time for, so
   * none is made again by a later stop or a restart. ⚑ Whoever made the start: a wake-up's own, or
   * a message's that got there first. ⛔ **Not the words it carries**: those are kept as told once
   * they are sent ({@link theWordsAboutItsJobsWereSent}), so a life that dies before taking them
   * leaves them owed. ⛔ **It never throws** — it runs as a life registers.
   */
  itsStartWasMade(conversation: string, wakeUp: WakeUp | undefined): void {
    try {
      // ⚑ A start this app made by itself was kept as made before it was made.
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

  /**
   * 🔴 **This app's words about a conversation's jobs were sent to its provider: they are kept as
   * told** ({@link wordsHeld}), so no later plan owes them again. ⚑ Only here, where the words are
   * taken: a life that dies after it came up and before it took them leaves them owed, and the next
   * launch holds them again. ⚠️ A crash between this send and this write tells them twice, which is
   * the side a word that must not be lost errs on. ⛔ **It never throws** — it runs as a turn begins.
   */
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

  /**
   * ⚑ **D-029 · its timer** — at its start, or after {@link WAKE_CHECK_MS} at the most, when the
   * clock is read again. ⛔ Never the reason this process stays alive ({@link countTheIdleMinutes}'
   * idiom).
   */
  setItsWakeUpTimer(conversation: string, wakeUp: WakeUp, wait: number): void {
    const timer = setTimeout(
      () => this.host.itsTimeCame(conversation, wakeUp),
      Math.min(Math.max(wait, 0), WAKE_CHECK_MS),
    )
    if (typeof timer.unref === 'function') timer.unref()
    wakeUp.timer = timer
  }
}
