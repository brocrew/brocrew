import type { RuntimeHostDeps } from '../host-dependencies'
import { sessionSignInKey } from './sign-ins'
import type { ScheduleLevel } from '../../../shared/agent-state-contracts'
import type {
  ProviderHomesReprovision,
  ProvidersChangedMessage,
  RuntimeEventMessage,
} from '../../../shared/runtime-ipc'
import type { CalendarSource } from '../../../shared/schedule-wake'
import type { OpenTurn } from '../../db/session-store'
import { providerAuthPolicies } from '../../providers/index'
import type { CompactionRequest } from '../compact-conversation'
import { CurrentProviderLimitFacts } from '../current-provider-limit-facts'
import { toWireEvent } from '../event-wire'
import { promptUpdatesFor } from '../kept-prompt-start'
import { RecordWriteFailed } from '../record-write'
import { receiptStamp } from '../schedule-evidence'
import type { SessionEnding, WhatAFailedTurnWasFor } from '../session-disclosures'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { RemoteSessionDisconnected } from '@brobot2/runtime/remote'
import { type HostedSession, TURN_ENDINGS } from './hosted-session'
import { compactionClearsContext } from './reopens'
import {
  endsOnlyProviderWork,
  type ProviderUsageEvent,
  type RuntimeEvent,
  type TurnLimit,
} from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type { QuestionDelivery } from './question-delivery'
import type { StallNotices } from './stall-notices'
import type { WakeUpArming } from './wake-up-arming'

/** What EventDelivery reaches in RuntimeHost, each read only when called. */
interface EventDeliveryHost {
  scheduleSave(id: string): Promise<unknown> | undefined
  isClosing(): boolean
  stateMayHaveMoved(id: string): void
  streamBroke(session: HostedSession): void
  finishStream(session: HostedSession, ending: SessionEnding): Promise<void>
  confirmedTurn(session: HostedSession): void
  aReopenIsBeingDecidedFor(): Map<string, number>
  aTurnWentIn(): WeakSet<HostedSession>
  deliveryFailures(): { session: HostedSession; errors: RecordWriteFailed[] } | null
  homeCopies(): Map<
    Provider,
    Map<
      string,
      ProviderHomesReprovision['profiles'][number] & {
        newerOnly?: true
        stillWanted?: () => boolean
      }
    >
  >
  itsStreamBroke(): WeakSet<HostedSession>
  providerFailedWith(): Map<string, string>
  providerLimitFacts(): CurrentProviderLimitFacts
  providerLimitLives(): Map<string, { readonly provider: Provider; readonly life: object }>
  rejectedMachineLogins(): Map<string, object>
  theResets(): Map<Provider, { readonly at: number; readonly timer: ReturnType<typeof setTimeout> }>
  setDeliveryFailures(value: { session: HostedSession; errors: RecordWriteFailed[] } | null): void
  setWallsForTheHold(value: null): void
  theProgramLoginReaches(session: HostedSession): boolean
  aScheduleRowWasKept: WakeUpArming['aScheduleRowWasKept']
  aWindowSeesIt(session: HostedSession): boolean
  compactBeforeTheNextInput(session: HostedSession): void
  copyHomeWhenIdle(provider: Provider, key: string): Promise<void>
  emit(session: HostedSession, message: RuntimeEventMessage): void
  endOnAMovedSignIn(
    session: HostedSession,
    wasFor: WhatAFailedTurnWasFor,
    refusedCopy: unknown | null,
  ): Promise<void>
  flushQueued(session: HostedSession): void
  forgetARefusedLogin(key: string | null, provider: Provider): boolean
  invalidateProviderLimitFacts(): void
  isCurrentLife(session: HostedSession): boolean
  itsCalendar(): CalendarSource
  keepAWindowFirstSeen(): void
  keepWhatALimitCut(session: HostedSession, turn: OpenTurn, limit: TurnLimit): void
  keepWhatItsProgramCut(session: HostedSession): void
  settleUsageRefusableInput(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
    at: number,
  ): void
  lookAtTheLimitAgain(provider: Provider): void
  markItsProvidersReset(session: HostedSession, at: number): RuntimeEventMessage[]
  noteStaleEvent(session: HostedSession): void
  noteTheWindowsSeen(provider: Provider, event: ProviderUsageEvent): void
  noteWhatATurnSaysOfTheKey(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void
  now(): number
  providersMoved(message: ProvidersChangedMessage): void
  publishAgentInfoIfChanged(session: HostedSession): void
  publishProviderLimitFactsSoon(conversation?: string): void
  readsAnOlderLogin(session: HostedSession): boolean
  reconcileWork(holders?: ReadonlySet<string>): void
  record(session: HostedSession, write: () => void, table?: string): void
  recordLimitAccount(session: HostedSession): void
  recordMemoryNotes(session: HostedSession): RuntimeEventMessage | null
  recordPlanPhase(session: HostedSession): void
  recordWhatItReportsRunning(session: HostedSession): void
  refusedLoginOfSession(session: HostedSession): string | null
  rememberLedgerOrdinal(session: HostedSession, ordinal: number): void
  reopenForWhatWaits(session: HostedSession): void
  retryAskRecording(session: HostedSession, beforeAnotherRow: boolean): boolean
  routeRequest: QuestionDelivery['routeRequest']
  sayWhatIsScheduled(
    session: HostedSession,
    at: number,
    stated: ScheduleLevel | null,
  ): RuntimeEventMessage | null
  sayWhetherALevelMovedItsWork: StallNotices['sayWhetherALevelMovedItsWork']
  sayingARefusedCopyIsReplaced(session: HostedSession, event: RuntimeEvent): RuntimeEvent
  showWriteFailure(session: HostedSession, error: RecordWriteFailed): void
  takeLedgerOrdinal(session: HostedSession): number
  takeTheLevels(session: HostedSession, event: RuntimeEvent): void
  takeTheUsage(session: HostedSession, event: ProviderUsageEvent): void
  takeWhatItsStopEnded(session: HostedSession, event: Extract<RuntimeEvent, { type: 'turn' }>): void
  tellItWhatCompactedIt(session: HostedSession, request: CompactionRequest): void
  tellWhoeverGaveTheWork(holder: string): void
  theCopyHeldNow(session: HostedSession): unknown | null
  theOpenTurnOf(session: HostedSession): OpenTurn | null
  theStateWasAskedFor(conversation: string): void
  wakeForOwedQuestions: QuestionDelivery['wakeForOwedQuestions']
  whatItsTurnWasFor(session: HostedSession): WhatAFailedTurnWasFor
}

type EventDeliveryDeps = Pick<RuntimeHostDeps, 'store'>

/** Delivery of one provider event to its session: the ledger, the sinks and what the event sets off. */
export class EventDelivery {
  constructor(
    private readonly readDeps: () => EventDeliveryDeps,
    private readonly host: EventDeliveryHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): EventDeliveryDeps {
    return this.readDeps()
  }

  async pump(session: HostedSession, deliver: (event: RuntimeEvent) => void): Promise<void> {
    let ending: SessionEnding = 'stream-ended'
    let disconnected = false
    try {
      for await (const event of session.handle.events()) {
        // ⛔ **`break`, not `continue`** (293 §3). A pump that has stopped being this conversation's
        // pump has nothing left to do, and leaving the `for await` is also the only way this code
        // can ask the adapter to let its iterator go: the protocol calls `return()` on the way out.
        // ⚠️ `ending` is left where it was on purpose — {@link finalize} is memoized and the
        // finalization that outran this loop has already named the ending. The value only matters
        // on a path where nothing finalized, and there `stream-ended` is the honest word.
        if (!this.host.isCurrentLife(session)) {
          this.host.noteStaleEvent(session)
          break
        }
        const schedulingFrame =
          event.type === 'scheduled_work' || event.type === 'conversation_reset'
        if (schedulingFrame) {
          const pending = this.host.scheduleSave(session.id)
          if (pending !== undefined) {
            await pending
            if (!this.host.isCurrentLife(session)) {
              this.host.noteStaleEvent(session)
              break
            }
          }
        }
        try {
          deliver(event)
        } catch (error) {
          if (!(error instanceof RecordWriteFailed)) throw error
        }
        // Keep allocation and publication of the frame's ordinals together. Its ordinary
        // save can settle after publication, before this pump takes another frame.
        if (schedulingFrame) {
          const pending = this.host.scheduleSave(session.id)
          if (pending !== undefined) await pending
        }
      }
    } catch (error) {
      if (
        error instanceof RemoteSessionDisconnected &&
        this.host.isCurrentLife(session) &&
        session.closing === null &&
        session.finalizing === null &&
        !this.host.isClosing()
      ) {
        disconnected = true
        session.liveness.disconnect()
        this.host.stateMayHaveMoved(session.id)
        return
      }
      ending = 'stream-failed'
      this.host.streamBroke(session)
      deliver({
        type: 'error',
        message: `event stream failed: ${errorMessage(error)}`,
        fatal: true,
      })
    } finally {
      // The finalizer waits for this pump to drain, so it must run without being awaited here.
      if (!disconnected) void this.host.finishStream(session, ending)
    }
  }

  deliver(session: HostedSession, given: RuntimeEvent): void {
    const previous = this.host.deliveryFailures()
    const errors: RecordWriteFailed[] = []
    this.host.setDeliveryFailures({ session, errors })
    try {
      this.deliverEvent(session, given, errors)
      if (given.type === 'turn') this.host.confirmedTurn(session)
    } finally {
      this.host.setDeliveryFailures(previous)
      if (previous?.session === session) previous.errors.push(...errors)
      else for (const error of errors) this.host.showWriteFailure(session, error)
    }
  }

  private deliverEvent(
    session: HostedSession,
    given: RuntimeEvent,
    failures: RecordWriteFailed[],
  ): void {
    const keepGoing = <T>(step: () => T, fallback: T): T => {
      try {
        return step()
      } catch (error) {
        if (!(error instanceof RecordWriteFailed)) throw error
        return fallback
      }
    }

    // ⛔ **Before `observe`, and before the ordinal is taken** (293 §3). A stale yield must not move
    // the liveness of a finalized session either, and an ordinal handed out here is an ordinal the
    // next life cannot use.
    //
    // ⚠️ **Not redundant with the pump's own fence**, which is the other caller: `pumpEvents`
    // delivers a fatal `error` from its `catch` as well, and a stream that fails after the drain
    // gave up would otherwise report the death of the old life into the new one.
    if (!this.host.isCurrentLife(session)) {
      this.host.noteStaleEvent(session)
      return
    }
    if (given.type === 'session' || given.type === 'error' || given.type === 'turn')
      this.host.recordLimitAccount(session)
    const event = this.host.sayingARefusedCopyIsReplaced(session, given)

    if (
      event.type === 'turn' &&
      event.state === 'completed' &&
      event.onAKey !== true &&
      !this.host.readsAnOlderLogin(session) &&
      this.host.theProgramLoginReaches(session)
    ) {
      this.host.forgetARefusedLogin(this.host.refusedLoginOfSession(session), session.provider)
    }

    // What was being compacted as this row came in. Delivering it can queue words that start a
    // waiting compaction, and that one is not this row's to end.
    const compactingAsItCame = session.explicitCompaction
    session.liveness.observe(event)
    // A fragment a later event states whole: proof the provider is working, and nothing to keep.
    if (event.type === 'unknown' && event.passing === true) return
    this.host.retryAskRecording(session, true)
    // ⚑ A turn its provider began itself: a continuation of a cut turn is never sent after it.
    if (event.type === 'provider_turn') {
      session.personalHandover++
      session.personalWorkTurn = null
      this.host.aTurnWentIn().add(session)
    }
    // ⚑ **F084 · a turn's ending**: what its stop ended, for the notice and the turn after it.
    if (event.type === 'turn') this.host.takeWhatItsStopEnded(session, event)
    // …and what it says about the saved key: refused for billing, or working again.
    if (event.type === 'turn') this.host.noteWhatATurnSaysOfTheKey(session, event)
    if (
      event.type === 'scheduled_work' &&
      (event.jobs !== undefined ||
        event.receipt?.action === 'create' ||
        event.receipt?.action === 'cancel')
    ) {
      session.providerSpokeOfItsJobs = true
    }
    // ⚑ A usage reading is kept for the Providers screen and is no row of the conversation — unless
    // it is an older login's.
    if (event.type === 'provider_usage') {
      // ⚑ F096 — which windows arrive is noted from every life, an older login's too: it is a
      // record of what the provider sends, not of the account's figures.
      this.host.noteTheWindowsSeen(session.provider, event)
      if (!this.host.readsAnOlderLogin(session)) this.host.takeTheUsage(session, event)
      this.host.keepAWindowFirstSeen()
      return
    }
    if (event.type === 'turn' && event.state === 'completed' && session.itRetriedRejectedLogin) {
      delete session.itRetriedRejectedLogin
      delete session.itCarriedOnAfterARepair
    }
    // ⚑ A turn its provider refused on the login, in a conversation whose provider keeps running
    // (Codex keeps its app-server): if the sign-in has moved since, it ends as a child killed by a
    // stale sign-in does, and its teardown reopens it on the current one.
    if (
      event.type === 'turn' &&
      event.loginRefused === true &&
      session.itRetriedRejectedLogin !== true &&
      event.onAKey !== true &&
      session.diedOnAStaleSignIn !== true &&
      session.handle.checkSignIn !== undefined
    ) {
      // ⚑ Raised with the row, so its givers are told nothing until the reopen is decided.
      this.host
        .aReopenIsBeingDecidedFor()
        .set(session.id, (this.host.aReopenIsBeingDecidedFor().get(session.id) ?? 0) + 1)
      // ⚑ Which copy was refused: the one this life's Codex program was started on, when the home
      // still holds it, unchanged, as the refusal arrives. ⛔ One put there since, by Codex's own
      // renewal, a re-copy or a sign-in, cannot be shown to be what this program refused, however
      // long it has sat there: it is not replaced from inside this conversation.
      const now = this.host.theCopyHeldNow(session)
      void this.host.endOnAMovedSignIn(
        session,
        this.host.whatItsTurnWasFor(session),
        providerAuthPolicies[session.provider].copy.same(session.handle.signInCopyAtLaunch?.(), now)
          ? now
          : null,
      )
    }
    if (
      event.type === 'error' &&
      event.cause === 'auth' &&
      event.onAKey !== true &&
      providerAuthPolicies[session.provider].remembersRejectedMachineLogin &&
      !this.host.readsAnOlderLogin(session) &&
      this.host.theProgramLoginReaches(session)
    ) {
      const refusedLogin = this.host.refusedLoginOfSession(session)
      if (refusedLogin !== null) {
        this.host.rejectedMachineLogins().set(refusedLogin, {})
        this.host.providersMoved({ what: 'login', provider: session.provider })
      }
    }
    // Existing stale-login handling is unchanged outside the one rejected-turn retry.
    if (event.type === 'error' && event.fatal) {
      const canRenewRejected =
        (event.cause === 'auth_stale' || event.cause === 'auth') &&
        event.onAKey !== true &&
        session.itRetriedRejectedLogin !== true &&
        session.diedOnAStaleSignIn !== true &&
        session.renewal?.renewRejected !== undefined
      if (
        (event.cause === 'auth_stale' && session.itRetriedRejectedLogin !== true) ||
        canRenewRejected
      ) {
        if (canRenewRejected) {
          session.renewItsRejectedLogin = true
          const refusedLogin = this.host.refusedLoginOfSession(session)
          session.rejectedLoginToRenew =
            refusedLogin === null ? undefined : this.host.rejectedMachineLogins().get(refusedLogin)
        }
        session.diedOnAStaleSignIn = true
        session.whatItsFailedTurnWasFor = this.host.whatItsTurnWasFor(session)
        this.host
          .aReopenIsBeingDecidedFor()
          .set(session.id, (this.host.aReopenIsBeingDecidedFor().get(session.id) ?? 0) + 1)
      }
    }
    // ⚑ **F076 — background work its provider says has finished**, for a turn it starts by itself.
    // ⚠️ **One row per task**: Claude ends each twice, `task_updated` then `task_notification`
    // (the richer one), so the second is merged into the first.
    if (event.type === 'background_work' && event.ended !== undefined) {
      const ended = event.ended
      const earlier = session.finishedSinceItsLastTurn.some((one) => one.id === ended.id)
      session.finishedSinceItsLastTurn = earlier
        ? session.finishedSinceItsLastTurn.map((one) =>
            one.id === ended.id ? { ...one, ...ended } : one,
          )
        : [...session.finishedSinceItsLastTurn, ended]
    }
    // ⚑ **D-017 — what its provider failed with**, for a person told a message did not go
    // ({@link providerFailedWith}).
    if (event.type === 'error' && event.fatal && !this.host.providerFailedWith().has(session.id)) {
      this.host.providerFailedWith().set(session.id, event.message)
    }
    // ⚑ **Its provider's program stopped while a turn ran**: kept as a cut now, before that turn's
    // ending reaches its givers, and started again once ({@link keepWhatItsProgramCut}). A refused
    // login or bill is not a program stopping, nor a check of its adapter's, nor this app's own
    // stream breaking.
    if (
      event.type === 'error' &&
      event.fatal &&
      event.cause !== 'auth_stale' &&
      event.cause !== 'auth' &&
      event.billingRefused !== true &&
      event.endedByItsAdapter !== true &&
      !this.host.itsStreamBroke().has(session)
    ) {
      this.host.keepWhatItsProgramCut(session)
    }
    // 🔴 **708 · the list a person's command is decided against** — see {@link
    // HostedSession.commands}. ⚑ Every level REPLACES (`279`), so the last one wins; and it is
    // taken before anything below can hand a turn over, so a flush reads the list the provider
    // last stated rather than the one before it.
    if (event.type === 'provider_commands') {
      session.commands = {
        commands: event.commands,
        prefix: event.prefix,
        ...(event.dropped === undefined ? {} : { dropped: event.dropped }),
      }
    }
    // ⚑ **F093 · how full its context is** — the latest reading, for `whatIsBeingDone` and the
    // agent-input popup's share of the window.
    if (event.type === 'context_reading') session.latestContext = event.reading
    // ⚑ A compaction that says no size leaves no current reading: the one before it is too large.
    // One that says its size is followed by a reading of that size. ⛔ A sub-agent's compaction
    // is of its own context, not this conversation's.
    if (compactionClearsContext(event)) {
      session.latestContext = { kind: 'unknown' }
    }
    // 🔴 **723 · R81 — a card whose Cancel asks nothing**, remembered for the one writer of a
    // person's cancel — see {@link HostedSession.cancelsThatStopNothing}.
    if (event.type === 'permission_request' && event.cancelStopsNothing === true) {
      session.cancelsThatStopNothing.add(event.id)
    }
    // ⚑ **…and let go of when the card goes without an answer** (review): the provider resolved it,
    // or the turn ended — Codex clears every pending request at a turn's start, end or interruption
    // (051), so no card from before a `turn` row can still be answered.
    if (event.type === 'request_resolved') {
      session.cancelsThatStopNothing.delete(event.id)
      session.openCards.delete(event.id)
    }
    // 🔴 **723 · R83 — the turn a person's Stop was about has ended**, in whatever word, so the stop
    // is waiting on nothing now — see {@link HostedSession.stopStillAsked}. ⚑ Before the row is
    // written, so the unanswered-stop check that races this ending reads it.
    if (event.type === 'turn') session.stopStillAsked = null
    if (event.type === 'turn') session.cancelsThatStopNothing.clear()
    // ⚑ A card can outlive its turn while the provider still waits on it, so the wait ending is
    // what lets the cards go, as the window's transcript does.
    if (event.type === 'status' && event.state !== 'waiting_permission') session.openCards.clear()
    // ⚑ **F074 — a row that can move a wall** (a limit said, a limit cleared, a turn that worked or
    // was refused): the hold reads the walls again ({@link theResetItWaitsFor}).
    if (event.type === 'error' || event.type === 'provider_limit_clear' || event.type === 'turn') {
      this.host.setWallsForTheHold(null)
      this.host.invalidateProviderLimitFacts()
    }
    // ⚑ **…and when the provider clears a limit in its own words, what waited may go now** — once
    // this row is down, so the walls read count it ({@link lookAtTheLimitAgain}). ⛔ Not on a
    // completed turn: a person's local command completes without reaching the provider.
    if (event.type === 'provider_limit_clear') {
      const provider = session.provider
      if (this.host.theResets().has(provider))
        queueMicrotask(() => this.host.lookAtTheLimitAgain(provider))
    }
    // 🔴 **D-039 · what this life owes its first turn is owed AGAIN where the model may no longer
    // hold it** — see {@link HostedSession.firstTurnLead}: a compaction rewrote the history it rode
    // in, or a turn this app ended as `failed` may have taken it to a provider that never began it.
    // ⚑ Redundant at worst: a lead the model still holds is read twice.
    const contextRebuilt =
      event.type === 'conversation_reset' ||
      (event.type === 'compaction' && event.parentToolCallId === undefined)
    const rejected =
      event.type === 'turn' && event.state === 'failed' && event.wordOf === 'this-app'
    if (contextRebuilt || (rejected && session.turnOpened)) {
      session.turnBlockSnapshot = {
        ...session.turnBlockSnapshot,
        promptUpdates: contextRebuilt
          ? session.promptStartBaseline.updates
          : promptUpdatesFor(this.deps.store, session.id, session.promptStartBaseline, true),
        currentWork: null,
      }
    }
    if (event.type === 'compaction' || rejected) {
      session.firstTurnLead = session.lifeLead
      session.firstTurnLeadIs = 'whole'
    }
    // Stamped once, here, and used for both the ledger row and the message: "when did this
    // happen" has to be a single answer (Slice 2 · 001).
    const at = this.host.now()
    // ⚑ A scheduling call's receipt is kept with the calendar it was read under: a job's time is
    // placed only on that one ({@link receiptStamp}).
    const wire = toWireEvent(
      session.provider,
      event.type === 'scheduled_work' && event.receipt !== undefined
        ? { ...event, receipt: { ...event.receipt, stamp: receiptStamp(this.host.itsCalendar()) } }
        : event,
    )
    if (wire.type === 'permission_request' || wire.type === 'user_input_request') {
      session.openCards.set(wire.id, { asked: wire, at })
    }
    // ⚑ **D-017 · R11 — the levels an agent's state reads** ({@link agentStateOf}), taken as the
    // provider states them, at this event's own moment. ⛔ Whether the process runs is not one of
    // them.
    this.host.takeTheLevels(session, event)
    // 🔴 **575 · what it is DOING, from the same stream and with the same stamp** — see
    // {@link BeingDoneTracker}.
    //
    // ⛔ **Here rather than beside `liveness.observe` above, and the reason is the line between
    // them.** That call is deliberately made before the event is SENT, *"so the renderer can never
    // see an event that contradicts the liveness shown next to it"* — this publishes nothing, so
    // it has no such ordering to keep and takes the better stamp instead: the one this method's own
    // comment says is the single answer to *when did this happen*. ⚑ A second `this.host.now()` would
    // be a second answer to it, on a row whose whole subject is WHEN.
    //
    // ⚠️ **Above the sink gate, with the durable writes**, for {@link recordMemoryNotes}' reason
    // read one question over: a conversation nobody is watching is the ORDINARY case for *what is
    // each agent doing* — every agent-spawned child is one — so a fold that only happened while a
    // window was open would be missing from exactly the conversations this read exists for.
    const wasReplying = session.beingDone.current.streaming
    session.beingDone.observe(event, at)
    // 🔴 **541 · a reply starting or ending moves the one state** when the provider's own status is
    // not already saying `working` — text is a row that marks nothing, so without this a reply that
    // streams after `idle` (or ends after it) would leave the state as it was last read.
    if (
      session.beingDone.current.streaming !== wasReplying &&
      session.handle.status() !== 'working'
    )
      this.host.theStateWasAskedFor(session.id)
    const workAncestry = session.workAncestry.observe(wire)
    if (wire.type === 'conversation_reset') session.ancestrySeed = undefined
    // The ordinal is taken and the row written whether or not anyone is listening.
    // Recording is what makes the session survive the process; if it only happened
    // while a window was open, closing one would punch holes in the ledger and the
    // resumed transcript would be missing exactly the events nobody watched.
    // ⚑ A turn its provider's usage limit ended: the turn, read before its ending closes it.
    const cutByALimit =
      event.type === 'turn' && event.state === 'failed' && event.limit !== undefined
        ? this.host.theOpenTurnOf(session)
        : null
    const ordinal = this.host.takeLedgerOrdinal(session)
    session.workAncestry.remember({ event: wire, ordinal, at })
    if (wire.type === 'conversation_reset') session.workAncestryAfter = ordinal
    keepGoing(() => {
      this.host.record(session, () => this.deps.store.append(session.id, ordinal, wire, at))
      this.host.rememberLedgerOrdinal(session, ordinal)
      this.host.aScheduleRowWasKept(session.id, ordinal, wire, at)
    }, undefined)
    if (cutByALimit !== null && event.type === 'turn' && event.limit !== undefined) {
      this.host.keepWhatALimitCut(session, cutByALimit, event.limit)
    }
    const life = this.host.providerLimitLives().get(session.id)?.life
    if (life !== undefined && !this.host.readsAnOlderLogin(session)) {
      if (this.host.providerLimitFacts().observe(session.id, life, session.provider, event, at))
        this.host.publishProviderLimitFactsSoon(session.id)
    }
    // 🔴 **740 · R99 (`736` F-8) — a plan the adapter settled with no card, written down** by the
    // next event the conversation delivers — {@link recordPlanPhase}. ⚠️ Above the sink gate with
    // the other durable writes: an agent-spawned child that plans has no window, and its row must say
    // it is planning all the same (`741`: a reopen then releases it). ⛔ Reported below, after this
    // event is sent (`740`'s review).
    keepGoing(() => this.host.recordPlanPhase(session), undefined)

    // ⛔ **The memory-note boundary is observed ABOVE the sink gate, with the durable writes and
    // not with the publishing** (318, found reviewing this dispatch's own diff). It reads as
    // house-keeping and it is a LEDGER WRITE: `publishOurs` appends before its own `alive` check
    // for the reason this method's comment gives four lines up — *"the ordinal is taken and the row
    // written whether or not anyone is listening… if it only happened while a window was open,
    // closing one would punch holes in the ledger"*. ⚠️ **And this row's hole would be permanent**,
    // not merely a gap: the next turn retakes the snapshot, so a note missed here can never be
    // reported again. Closing the window on a turn that had just written a memory lost the one row
    // this dispatch exists to produce.
    //
    // ⚑ **Every turn ENDING, not only `idle`.** A turn can end `errored` — a child that dies mid-turn
    // never publishes an idle at all — and `session-store.ts` already treats `ended`/`errored` as
    // turn boundaries when it closes the turn row. A note observed only on the happy path is a note
    // lost exactly when something went wrong.
    //
    // ⛔ **Observed and RECORDED here; DELIVERED below** (320). The note's ordinal is one higher than
    // this event's, so sending it from inside this window is sending `182` before `181` — see
    // {@link recordOurs}, where the split is argued. `recordMemoryNotes` hands the message back
    // instead of publishing it.
    const note =
      event.type === 'status' && TURN_ENDINGS.has(event.state)
        ? keepGoing(() => this.host.recordMemoryNotes(session), null)
        : null
    // 🔴 **What is scheduled, said as a receipt or a level changes it** ({@link sayWhatIsScheduled})
    // — recorded here, delivered below, for the note's reason.
    const listing =
      wire.type === 'scheduled_work'
        ? keepGoing(
            () =>
              this.host.sayWhatIsScheduled(
                session,
                at,
                wire.jobs === undefined ? null : { jobs: wire.jobs, dropped: wire.dropped ?? 0 },
              ),
            null,
          )
        : null
    // 🔴 **Its provider began a new conversation under it** — marked where its scheduling
    // evidence reads it ({@link markItsProvidersReset}), recorded here and delivered below.
    const reset =
      event.type === 'conversation_reset'
        ? keepGoing(() => this.host.markItsProvidersReset(session, at), [])
        : []
    // ⚑ A turn that ended opened by nobody's words now ({@link HostedSession.aPersonsWordsOpenedIt}),
    // ⚑ and what had finished in the background was its to see (F076).
    if (event.type === 'status' && TURN_ENDINGS.has(event.state)) {
      session.turnsEnded += 1
      session.aPersonsWordsOpenedIt = false
      session.finishedSinceItsLastTurn = []
      session.itsWorkWasReadBeforeItsWords = false
    }

    // 🔴 **Where a parent is told that work it gave out stopped being driven** (400, criterion 4).
    //
    // ⛔ **Here, with the durable writes and above the sink gate** — {@link recordMemoryNotes}
    // states the rule and this obeys it for the sharpest version of its reason: an unattended child
    // is the ORDINARY case for work going undriven, so a notice that only happened while a window
    // was open would be missing from exactly the conversations it is about. ⚠️ **That is the hazard
    // HO-018 §6 asks to be put on the path**, and it is on it: nothing below reads a sink.
    //
    // ⚑ **Only after an event that can move a task**, which is the same two types the fold branches
    // on. Asking after every delta would be one ledger fold per token.
    if (event.type === 'turn' || event.type === 'status') {
      keepGoing(() => this.host.tellWhoeverGaveTheWork(session.id), undefined)
      if (event.type === 'turn' || (event.type === 'status' && TURN_ENDINGS.has(event.state)))
        keepGoing(() => this.host.reconcileWork(new Set([session.id])), undefined)
    }
    // ⚑ **D-033 · a `working` status before the words of a turn of ours**: they compare again.
    if (event.type === 'status' && event.state === 'working' && !session.turnOpened) {
      session.itsWorkWasReadBeforeItsWords = true
    }
    // 🔴 **D-033 · and a background level, which the fold branches on too (D-013)** — every window
    // is told when it stalled the work held on it; ⛔ no notice is asked here, its giver is told at
    // the next `turn` or `status` row, as before.
    if (
      event.type === 'background_work' ||
      (event.type === 'scheduled_work' && event.jobs !== undefined)
    ) {
      keepGoing(() => this.host.sayWhetherALevelMovedItsWork(session, event), undefined)
    }

    // 🔴 **Where a request this conversation raised is sent** (394, S4).
    //
    // ⛔ **RECORDED here, above the sink gate, with the durable writes** — {@link recordMemoryNotes}
    // states the rule and this row obeys it for the same reason: an unattended child is the ordinary
    // case for a routed question, so a routing that only happened while a window was open would be
    // missing from exactly the conversations it is about. ⚑ It is DELIVERED below, after the request
    // it names, because its ordinal is one higher.
    //
    // ⚠️ **Handed BOTH events**, and each is doing a different job: the adapter's is the one whose
    // shape can still be classified — zod strips an undocumented key on the way to `wire` — and the
    // wire's is what says the contract accepted it at all. See {@link routeRequest}.
    const routed = keepGoing(() => this.host.routeRequest(session, event, wire), null)
    // 🔴 **D-042 · R5 — what the provider reports it runs, kept on the row** — above the gate, so a
    // helper nobody watches is recorded too.
    keepGoing(() => this.host.recordWhatItReportsRunning(session), undefined)

    // A dead sink is not an error: the window is gone and its sessions are being
    // closed; dropping is better than throwing into teardown.
    //
    // ⚑ **The note's ROW survived this branch and its message does not, which is the point of the
    // split** (320): the append above is unconditional, the sends below are not.
    //
    // 🔴 **A BLOCK rather than an early return, and that is 396 §2.1** (from `395` §6). ⛔ **This
    // gate answers *is anybody looking?*, and what used to sit under it was one line that has
    // nothing to do with looking** — {@link flushQueued}, which hands work to a PROVIDER. ⚠️ A
    // `return` makes every line after it conditional on attention by position rather than by
    // decision, which is how the flush came to be under it: {@link NO_SURFACE}'s own note argues
    // that *"every `if (!sink.alive) return` in this class takes the branch it already takes for a
    // window that has gone"*, which is true of every line that DELIVERS TO A SURFACE and was never
    // true of that one.
    if (this.host.aWindowSeesIt(session)) {
      const ancestry = session.workAncestry.delivery(wire, workAncestry)
      this.host.emit(session, {
        sessionId: session.id,
        ordinal,
        at,
        event: wire,
        ...(ancestry === undefined
          ? {}
          : { workAncestry: { ...ancestry, after: session.workAncestryAfter } }),
      })
      // ⚑ The level a receipt or a provider's level changed, after the row that changed it; never
      // with a note, which only a turn's end writes.
      if (listing !== null) this.host.emit(session, listing)
      for (const row of reset) this.host.emit(session, row)
      if (note !== null) this.host.emit(session, note)
      // The provider reports its model/effort asynchronously, and can REROUTE mid-session. Liveness
      // only publishes on a state change, so without this the panel would keep showing the model the
      // session started with (081).
      this.host.publishAgentInfoIfChanged(session)
      // 🔴 **The routing row goes out here, AFTER the request it names** (394, and `320`'s
      // ordering). It was RECORDED above this gate — see {@link routeRequest} — because it is a
      // ledger write, and a ledger write that only happened while a window was open would punch a
      // hole in the ledger of every unattended child. ⛔ Sending it from up there would put ordinal
      // `N+1` on the wire before `N`, which is the disorder `320` measured and closed.
      if (routed !== null) this.host.emit(session, routed)
    }
    if (compactingAsItCame !== undefined && session.explicitCompaction === compactingAsItCame) {
      if (
        event.type === 'compaction' &&
        event.trigger === 'manual' &&
        event.parentToolCallId === undefined
      ) {
        const request = session.explicitCompaction
        delete session.explicitCompaction
        keepGoing(() => this.host.tellItWhatCompactedIt(session, request), undefined)
      } else if (given.type === 'turn' && !endsOnlyProviderWork(given)) {
        delete session.explicitCompaction
      }
    }
    for (const error of failures.splice(0)) this.host.showWriteFailure(session, error)
    // A queued message goes when the turn it was waiting behind ends (077).
    //
    // ⚠️ **Keyed on the `idle` STATUS EVENT, not on every event.** `idle` is the app's own definition
    // of "we are no longer driving a turn" (042's ruling), so it fires once per turn boundary — which
    // makes a flush that failed wait for the next boundary instead of being retried against every
    // delta that follows. Everything else a turn emits leaves the queue alone.
    //
    // 🔴 **OUTSIDE the gate, and LAST** (396 §2.1). ⛔ **A spawned session's sink is
    // {@link NO_SURFACE}, whose `alive` is `false`** — so under the gate this line never ran for
    // exactly the conversations a mailbox exists for, and a message queued to a busy child nobody
    // was watching waited for somebody to open it. ⚑ *Whether work happens must never depend on
    // whether anybody is looking at it.*
    //
    // ⚠️ **Last, because `395` named the hazard of moving it: it changes when a `user_turn` is
    // published relative to the status that triggered it.** ⛔ From here nothing this event owed the
    // wire is still unsent, so a flush that published synchronously could not overtake it — the
    // ordering holds by POSITION rather than by the fact that {@link runFlush} happens to await
    // first, which is a fact a later edit is free to change.
    if (event.type === 'turn') {
      if (!endsOnlyProviderWork(event))
        keepGoing(() => this.host.settleUsageRefusableInput(session, event, at), undefined)
      if (event.state === 'completed' || event.state === 'interrupted') {
        session.questionWakeDue = { at, completed: event.state === 'completed' }
      } else delete session.questionWakeDue
    }
    if (event.type === 'status' && TURN_ENDINGS.has(event.state)) {
      const wake = session.questionWakeDue
      delete session.questionWakeDue
      if (event.state === 'idle') {
        if (!this.host.aReopenIsBeingDecidedFor().has(session.id))
          this.host.compactBeforeTheNextInput(session)
        if (wake !== undefined) this.host.wakeForOwedQuestions(session, wake)
        this.host.flushQueued(session)
      }
    }
    // ⚑ **Work that ran in the background is one thing a reopen on the current sign-in waits for**
    // — so a level that moved asks again ({@link reopenForWhatWaits}).
    if (event.type === 'background_work') {
      const copy = this.host.homeCopies().get(session.provider)?.get(sessionSignInKey(session))
      if (copy?.newerOnly !== true || copy.stillWanted !== undefined)
        void this.host.copyHomeWhenIdle(session.provider, sessionSignInKey(session))
      this.host.reopenForWhatWaits(session)
    }
  }
}
