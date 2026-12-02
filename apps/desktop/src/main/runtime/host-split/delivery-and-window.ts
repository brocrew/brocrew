import {
  type Caller,
  theSurfaceAsking,
  sessionSpeakingAs,
  agentCallerId,
  THE_APP_ITSELF,
  type RuntimeEventSink,
} from '../conversation-caller'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import { AStartThatDidNotHappen } from '../session-unavailable'
import {
  hasSomethingToSend,
  NOTHING_TO_SEND,
  type CreatedSession,
  type ResumedSession,
  type CreateSessionInput,
  type RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import { recheckHandedPaths } from '../handed-path'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { theProviderLostIt } from './reopens'
import { errorMessage } from '@brobot2/runtime/wire-values'
import {
  aRowADeliveryCanStart,
  type RecordedSession,
  type WaitingMessage,
} from '../../db/session-store'
import { DEFAULT_PROFILE_ID } from '../../connections/homes'
import { NO_SURFACE } from './unclaimed-sessions'
import type { HostedSession } from './hosted-session'
import { ITS_JOB_MESSAGES_WERE_NOT_DELIVERED } from './wakes-and-restarts'
import { type QueuedMessage, newQueuedMessageId } from '../queued-message'
import type { IntoItsLedger, Startable } from './deliveries'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { LaunchRegistry } from '../launch-registry'
import type { questionText } from '../question-rails'
import type { Provider } from '@brobot2/shared'
import type { QueuedMessageEvent, ReopenedEvent } from '../../../shared/conversation-events'
import type { AdmittedSpawn } from '../spawn-rails'

/** The live RuntimeHost state and operations these doors use. */
export interface DeliveryAndWindowHost {
  aPersonsWindowMayTakeIt(sessionId: string, window: RuntimeEventSink): boolean
  aRefusalAPersonReads(failed: unknown, id: string, reopening?: boolean): unknown
  acceptedWithoutReceipt(): Map<string, Set<string>>
  appendIntoItsLedger(sessionId: string, row: IntoItsLedger): boolean
  arrivals(): Map<string, Promise<void>>
  askAgainOnceItArrived(): Set<string>
  assertMayMessage(slot: SessionSlot, by: Caller): void
  attachHeldSession(
    sessionId: string,
    sink: RuntimeEventSink,
    how: 'attach' | 'claim',
  ): ResumedSession | null
  cleanUpAFailedStart(slot: SessionSlot): Promise<void>
  closeDrainTimeoutMs(): number
  deps(): Pick<RuntimeHostDeps, 'store'>
  flushQueued(session: HostedSession): void
  heldAtAStop(): Map<string, QueuedMessage[]>
  itsCallerMessagesAService(service: string, by: Caller): boolean
  launches(): Pick<LaunchRegistry, 'closed'>
  messageDestination(address: string): string | null
  now(): number
  outboundQuestionWords(
    asker: string,
    receiver: string,
    request: Parameters<typeof questionText>[1] & { readonly piece?: string | null },
  ): string
  profiles(provider?: Provider): string[]
  publishOurs(session: HostedSession, event: QueuedMessageEvent): void
  publishStateIfChanged(session: HostedSession): void
  rebuiltFromItsRow(row: WaitingMessage): QueuedMessage
  refusalTranslated(error: unknown, refused?: string): unknown
  refusalsTranslated<T>(run: () => T, reopening?: boolean): T
  replacedBy(): Map<string, string>
  reserve(
    id: string,
    held: {
      readonly ownerId: string | null
      readonly ownerIsAPerson: boolean
      readonly commandedBy: string | null
      readonly spawnedBy: string | null
      readonly provider?: Provider
      readonly profileId: string | null
      readonly anAgentAskedForIt: boolean
    },
    launchKey: string | null,
  ): SessionSlot
  resumeSession(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey?: string | null,
    because?: ReopenedEvent['because'],
    page?: 'handed-on' | 'not-read',
    restoreArchive?: boolean,
  ): Promise<ResumedSession>
  restoreArchiveForADelivery(conversation: string): void
  runsNow(sessionId: string): boolean
  settleBeforeUse(owner: string): Promise<void>
  settleTeardown(sessionId: string, untilGone?: boolean): Promise<void>
  settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean>
  slots(): ReadonlyMap<string, SessionSlot>
  startSessionInProfile(
    slot: SessionSlot,
    input: CreateSessionInput,
    sink: RuntimeEventSink,
    profileId: string,
    namedBefore: readonly string[],
    spawn: AdmittedSpawn | null,
    recorded?: boolean,
  ): Promise<CreatedSession>
  startable(sessionId: string): Startable | null
  startingForADelivery(): Set<string>
  startingForADeliveryWithNoWindow(): Set<string>
  startsInFlight(): Map<string, Promise<string>>
  startupRepairs(): Set<string>
  stateMayHaveMoved(conversation: string): void
  tellGiverOfItsUnstartedBrief(
    holder: string,
    brief: Pick<WaitingMessage, 'kind' | 'piece' | 'rebrief'>,
    briefId: string,
    failure:
      'missing-session' | 'handoff-unconfirmed' | 'start-unconfirmed' | 'restart-unconfirmed',
  ): void
  tellWhoeverGaveTheWork(holder: string): void
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  wakingForItsJobs(): Set<string>
  withinMessagingReach(sessionId: string, by: Caller, me?: string | null): boolean
}

export class DeliveryAndWindow {
  constructor(private readonly host: DeliveryAndWindowHost) {}

  /**
   * ⚑ **D-017 · R1 — a delivery to a conversation that is not running: its rails, its start, then
   * the delivery**, behind whatever arrived before it ({@link afterWhatArrivedFirst}).
   *
   * ⛔ **Every rail that applies to the message is asked BEFORE the start**
   * ({@link refuseBeforeAStart}), so a refused message starts nothing. ⚑ The start belongs to the
   * person's window when a person wrote (R5); an agent's or this app's starts it with no window.
   * ⚑ **A start an agent's message asked for that did not happen** is a
   * {@link AStartThatDidNotHappen}, so `message_agent` answers with its true reason.
   *
   * ⛔ **…and before its place in the line is waited for.** A message behind a start already in
   * flight waits for that start — up to the launch's own bound — so the rails are asked ON ARRIVAL
   * too, and a refused message is refused at once and wakes nobody. ⚑ The line is still joined as
   * it arrives, so arrival order holds; the same rails are asked again at its turn, for the facts a
   * wait can change.
   *
   * ⚑ **D-016 · a give's brief takes this path too** ({@link giveWork}), and a new brief
   * ({@link updateWork}): `says` is `null` for each, and its rails were asked by its door before
   * anything was sent.
   */
  deliverWhenItRuns<T>(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    /**
     * ⚑ What the caller said these words are — `null`: a brief or a new brief, which names its
     * piece.
     */
    _says: AgentMessageKind | null,
    /** ⚑ **D-017 · R10** — handed the conversation it goes to: the one that took its place, if any. */
    deliver: (to: string) => Promise<T>,
    messageAct?: string,
  ): Promise<T> {
    return this.inLineWithItsRails(
      sessionId,
      text,
      by,
      attachments,
      messageAct,
      async (to, runs) => {
        if (runs) {
          this.aPersonsWindowTakesIt(to, theSurfaceAsking(by))
          return deliver(to)
        }
        const waker = sessionSpeakingAs(by)
        let ran: string
        try {
          ran = await this.ensureRunning(to, theSurfaceAsking(by))
        } catch (error) {
          throw waker === null ? error : new AStartThatDidNotHappen(error)
        }
        return deliver(ran)
      },
    )
  }

  /**
   * ⚑ **D-017 · R1 — the line a delivery to a conversation that is not running joins, its rails
   * asked on arrival and again at its turn** ({@link refuseBeforeAStart}): a refused delivery is
   * refused at once and starts nothing, and the line keeps arrival order. ⚑ **R10** — `atItsTurn`
   * is handed the conversation in its place, and whether it runs; one that does not had its rails
   * asked again just now, for the facts a wait can change.
   */
  inLineWithItsRails<T>(
    address: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    messageAct: string | undefined,
    atItsTurn: (to: string, runs: boolean) => Promise<T>,
  ): Promise<T> {
    const railsFor = (to: string): Promise<void> =>
      this.refuseBeforeAStart(to, text, by, attachments, messageAct)
    const onArrival = (async () => {
      const arriving = this.theOneInItsPlace(address)
      if (this.host.startupRepairs().has(arriving)) await this.host.settleBeforeUse(arriving)
      if (!this.host.runsNow(arriving)) await railsFor(arriving)
    })()
    const inLine = this.afterWhatArrivedFirst(address, async () => {
      // ⚑ A delivery refused on arrival passes its place in the line: nothing is started for it.
      await onArrival
      const to = this.theOneInItsPlace(address)
      if (this.host.runsNow(to)) return atItsTurn(to, true)
      await railsFor(to)
      return atItsTurn(to, false)
    })
    // ⚑ The caller hears a refusal on arrival at once; the line's own rejection of it is the same
    // refusal again, already answered.
    return onArrival.then(
      () => inLine,
      (refused: unknown) => {
        void inLine.catch(() => undefined)
        throw refused
      },
    )
  }

  /**
   * ⚑ **D-017 · R10 — the conversation that stands where this id stood**: itself, or — for a
   * conversation that could never be reopened — the one that took its place, followed to the end
   * of the chain.
   */
  theOneInItsPlace(sessionId: string): string {
    let now = sessionId
    for (let hops = 0; hops < 64; hops += 1) {
      const next = this.host.replacedBy().get(now)
      if (next === undefined) return now
      now = next
    }
    return now
  }

  /**
   * ⚑ **D-017 · R10 — the conversation that took this one's place, or `null` when none did** —
   * for a receipt that names where a message went.
   */
  tookItsPlace(sessionId: string): string | null {
    const now = this.theOneInItsPlace(sessionId)
    return now === sessionId ? null : now
  }

  /**
   * ⚑ **D-017 · R10 — every id this conversation stands for**: itself, and each conversation that
   * could never be reopened whose chain of replacements ends at it — so the work it gave, the
   * questions routed to it and the conversations it started under an old id are its own (`05` rule
   * 3: the new one replaces the old).
   */
  theIdsItStandsFor(sessionId: string): readonly string[] {
    return [sessionId, ...this.theOnesItTookThePlaceOf(sessionId)]
  }

  /** ⚑ **D-017 · R10** — {@link theIdsItStandsFor}, less itself: the ones it took the place of. */
  private theOnesItTookThePlaceOf(sessionId: string): readonly string[] {
    return [...this.host.replacedBy().keys()].filter(
      (old) => old !== sessionId && this.theOneInItsPlace(old) === sessionId,
    )
  }

  /**
   * ⚑ **D-017 · R10 — who commands a conversation NOW**: a commander that could never be reopened
   * commands through the one that took its place, so {@link mayCommand} answers the conversation in
   * its place as it answered the one it replaced.
   */
  commandedNow(target: { readonly ownerId: string | null; readonly commandedBy: string | null }): {
    readonly ownerId: string | null
    readonly commandedBy: string | null
  } {
    const commander =
      target.commandedBy === null ? null : sessionSpeakingAs({ ownerId: target.commandedBy })
    if (commander === null) return target
    const now = this.theOneInItsPlace(commander)
    return now === commander ? target : { ownerId: target.ownerId, commandedBy: agentCallerId(now) }
  }

  /**
   * ⚑ **D-017 · R10 — the conversation that started this one, as it stands now** — the durable
   * parent ({@link SessionStore.parentOf}), or the one in its place when it could never be
   * reopened. `null` for a conversation nobody started.
   */
  theParentInItsPlace(sessionId: string): string | null {
    const parent = this.host.deps().store.parentOf(sessionId)
    return parent === null ? null : this.theOneInItsPlace(parent)
  }

  /**
   * ⚑ **D-017 · R1 — one conversation's deliveries in the order they arrived**, the one that caused
   * its start first. ⚑ Each waits for the one ahead to be sent or held, whatever became of it.
   */
  afterWhatArrivedFirst<T>(sessionId: string, deliver: () => Promise<T>): Promise<T> {
    const ahead = this.host.arrivals().get(sessionId) ?? Promise.resolve()
    const mine = ahead.then(deliver)
    const settled = mine.then(
      () => undefined,
      () => undefined,
    )
    this.host.arrivals().set(sessionId, settled)
    // ⚑ **D-019 · a delivery on its way in is *active***, until the chain drains.
    this.host.stateMayHaveMoved(sessionId)
    void settled.then(() => {
      if (this.host.arrivals().get(sessionId) !== settled) return
      this.host.arrivals().delete(sessionId)
      this.host.stateMayHaveMoved(sessionId)
      // ⚑ **What a waiting delivery put off is asked again** ({@link aDeliveryIsAboutToDriveIt}):
      // work it drove is not owed anything, and work it did not is told now.
      if (this.host.askAgainOnceItArrived().delete(sessionId))
        this.host.tellWhoeverGaveTheWork(sessionId)
    })
    return mine
  }

  /**
   * ⚑ **D-017 · R1 — the rails a message meets, asked of a conversation that is not running** —
   * the ones {@link queueAs} asks inside its gate, so the conversation its started self would refuse
   * the message to is refused now, and nothing is started to be refused afterwards.
   *
   * ⚑ **An agent**: its reach ({@link withinMessagingReach}, as for a running one).
   * ⚑ **Anyone else**: a conversation this app can start; and for a surface — a person's window —
   * words to send, and what is attached still where it was. ⚑ **This app** is refused nothing more.
   * ⛔ **A caller that is none of those** — a commander — only one it would command as it runs.
   */
  async refuseBeforeAStart(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    messageAct?: string,
  ): Promise<void> {
    if (messageAct !== undefined) {
      if (this.host.messageDestination(sessionId) === null)
        throw new Error(`unknown session: ${sessionId}`)
      return
    }
    const me = sessionSpeakingAs(by)
    if (me !== null) {
      if (this.host.itsCallerMessagesAService(sessionId, by)) return
      if (!this.host.withinMessagingReach(sessionId, by, me)) {
        throw new Error(`unknown session: ${sessionId}`)
      }
      return
    }
    // ⚑ **A conversation starting or on its way out is waited on, and whose it is is asked first**
    // (203): a stranger is told what a running one tells it, so no phase shows through.
    const slot = this.host.slots().get(sessionId)
    const row = this.host.deps().store.recordedOne(sessionId)
    if (slot !== undefined) {
      if (by !== THE_APP_ITSELF) this.host.assertMayMessage(slot, by)
    } else if (row === null || this.host.startable(sessionId) === null) {
      throw new Error(`unknown session: ${sessionId}`)
    } else if (theSurfaceAsking(by) === null && !this.host.withinMessagingReach(sessionId, by)) {
      // ⛔ **A caller that is no person's window, no agent and not this app** — a commander (340) —
      // starts only a conversation it would command as it runs, and a restart hands command to no
      // caller that did not ask for it ({@link reserve}'s re-derived `commandedBy`): it fails closed,
      // before anything is started, with the word a conversation this host is not running gave it.
      throw new Error(`unknown session: ${sessionId}`)
    }
    if (theSurfaceAsking(by) === null) return
    if (!hasSomethingToSend(text, attachments.length)) throw new Error(NOTHING_TO_SEND)
    const cwd = slot?.session?.cwd ?? row?.cwd ?? null
    if (cwd === null) return
    const handed = await recheckHandedPaths(attachments, cwd)
    if ('refusal' in handed) throw new Error(handed.refusal)
  }

  /**
   * ⚑ **D-017 · R1 — the one door that starts a conversation for a delivery.**
   *
   * ⚑ **One start per conversation**: a second caller joins the start in flight. A conversation
   * still starting is waited on; one on its way out is waited out and started again — *still
   * closing* is never the answer while the wait lasts. ⚑ `window` is the person's window the start
   * belongs to (R5); `null` starts it with no window, claimable, as a spawn is. ⚑ D-042 · whoever
   * causes it, it starts on its own selected pair ({@link reopenSession}).
   *
   * ⛔ **It asks no rail**: every rail a message meets is asked before this is called
   * ({@link refuseBeforeAStart}). A start that fails rejects with what the reopen threw — its true
   * reason, never *not running*.
   */
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string> {
    if (this.host.startupRepairs().has(sessionId)) {
      return this.host.settleBeforeUse(sessionId).then(() => this.ensureRunning(sessionId, window))
    }
    // ⚑ A conversation put away that a delivery starts comes back from the archive first, as a
    // committed give brings its destination back: an answer, a message and a question all work in
    // sight, never out of it. ⚠️ Before this start is made, so what the restore carries on with is
    // the start this delivery then joins.
    if (!this.host.runsNow(sessionId) && !this.host.startsInFlight().has(sessionId)) {
      this.host.restoreArchiveForADelivery(sessionId)
    }
    const inFlight = this.host.startsInFlight().get(sessionId)
    if (inFlight === undefined && this.host.runsNow(sessionId)) {
      this.aPersonsWindowTakesIt(sessionId, window)
      return Promise.resolve(sessionId)
    }
    // A delivery that joins a wake-up's start carries words, so the scheduled plan is no longer
    // the only reason to start.
    if (inFlight !== undefined) this.host.wakingForItsJobs().delete(sessionId)
    const started = inFlight ?? this.startForADelivery(sessionId, window)
    if (inFlight === undefined) {
      this.host.startsInFlight().set(sessionId, started)
      // ⚑ **D-019 · a start on its way is *active***, until it lands or fails.
      this.host.stateMayHaveMoved(sessionId)
      const done = (): void => {
        if (this.host.startsInFlight().get(sessionId) !== started) return
        this.host.startsInFlight().delete(sessionId)
        this.host.stateMayHaveMoved(sessionId)
      }
      void started.then(done, done)
    }
    return started.then((ran) => {
      this.aPersonsWindowTakesIt(ran, window)
      return ran
    })
  }

  /**
   * ⚑ **D-017 · R1** — {@link ensureRunning}'s one start: wait out what is there, then reopen,
   * whichever caller's start it is, so every delivery that joins it meets the same outcome. A
   * conversation whose provider session is gone is refused as `its-session-is-gone`, and the caller
   * decides. ⚑ An id an earlier version replaced starts the one in its place.
   */
  async startForADelivery(sessionId: string, window: RuntimeEventSink | null): Promise<string> {
    if (this.host.replacedBy().has(sessionId)) {
      const ran = await this.ensureRunning(this.theOneInItsPlace(sessionId), window)
      const running = this.host.slots().get(ran)?.session ?? null
      if (running !== null) this.handWhatItHeldTo(sessionId, running)
      return ran
    }
    let slot = this.host.slots().get(sessionId)
    while (slot !== undefined && !this.host.runsNow(sessionId)) {
      if (slot.session === null && !onItsWayOut(slot)) await slot.arrived
      else await this.whenItHasStopped(slot)
      const now = this.host.slots().get(sessionId)
      // ⚠️ A stop that outlasted its bound: the reservation below says so, in its own words.
      if (now === slot && onItsWayOut(slot)) break
      slot = now
    }
    if (this.host.runsNow(sessionId)) return sessionId
    // ⚑ **R5** — a life this delivery starts with no window is one a person's window may take.
    const headless = window === null && !this.host.startingForADeliveryWithNoWindow().has(sessionId)
    if (headless) this.host.startingForADeliveryWithNoWindow().add(sessionId)
    const marked = !this.host.startingForADelivery().has(sessionId)
    if (marked) this.host.startingForADelivery().add(sessionId)
    try {
      if (this.aServiceThatNeverStarted(sessionId)) {
        await this.startTheRecordedConversation(sessionId, window)
      } else await this.host.resumeSession(sessionId, window, null, undefined, 'not-read')
      return sessionId
    } catch (error) {
      // ⚑ Another door's start took the reservation first: this delivery rides it.
      const raced = this.host.slots().get(sessionId)
      if (raced !== undefined && raced.session === null && !onItsWayOut(raced)) await raced.arrived
      if (this.host.runsNow(sessionId)) return sessionId
      if (theProviderLostIt(error) && !this.host.launches().closed) {
        try {
          for (const waiting of this.host.deps().store.messagesWaitingIn(sessionId)) {
            this.host.tellGiverOfItsUnstartedBrief(
              sessionId,
              waiting,
              waiting.messageId,
              'missing-session',
            )
          }
        } catch (noticeError) {
          console.warn(
            `runtime host could not read held briefs in ${sessionId}: ${errorMessage(noticeError)}`,
          )
        }
      }
      throw error
    } finally {
      if (headless) this.host.startingForADeliveryWithNoWindow().delete(sessionId)
      if (marked) this.host.startingForADelivery().delete(sessionId)
    }
  }

  /** Whether `conversation` is a service's one, recorded and never launched. */
  private aServiceThatNeverStarted(conversation: string): boolean {
    if (this.host.theServiceOf(conversation) === null) return false
    const row = this.host.deps().store.recordedOne(conversation)
    return row !== null && row.neverStarted && aRowADeliveryCanStart(row)
  }

  /**
   * Launch a recorded conversation for the first time, under its own id and with its saved settings.
   */
  async startTheRecordedConversation(
    conversation: string,
    window: RuntimeEventSink | null,
    reopen?: { launchKey: string | null },
  ): Promise<CreatedSession> {
    const recorded = this.host.deps().store.recordedOne(conversation)
    const row = this.host.deps().store.findLive(conversation)
    if (recorded === null || row === null) throw new Error(`unknown session: ${conversation}`)
    // ⛔ A first launch cut before its provider named it may have begun a record under the id it
    // asked for: no second first launch is made over it.
    if (this.host.deps().store.aLaunchWentUnnamed(conversation)) {
      throw new Error(`${conversation}'s first launch was cut before its provider named it`)
    }
    const profileId = row.profileId ?? DEFAULT_PROFILE_ID
    const parent = this.host.deps().store.parentOf(conversation)
    const slot = this.host.refusalsTranslated(
      () =>
        this.host.reserve(
          conversation,
          {
            ownerId: window?.ownerId ?? null,
            ownerIsAPerson: window?.aPersonIsBehindIt ?? false,
            commandedBy: parent === null ? null : agentCallerId(parent),
            spawnedBy: parent,
            anAgentAskedForIt: parent !== null,
            profileId,
          },
          reopen?.launchKey ?? null,
        ),
      reopen !== undefined,
    )
    try {
      return await this.host.startSessionInProfile(
        slot,
        {
          provider: recorded.provider,
          cwd: recorded.cwd,
          approvalMode: row.approvalMode ?? 'ask',
          profileId,
          ...(row.model === null ? {} : { model: row.model }),
          ...(row.reasoningEffort === null ? {} : { reasoningEffort: row.reasoningEffort }),
        },
        window ?? NO_SURFACE,
        profileId,
        this.host.profiles(),
        null,
        true,
      )
    } catch (error) {
      await this.host.cleanUpAFailedStart(slot)
      throw this.host.refusalTranslated(
        this.host.aRefusalAPersonReads(error, conversation, reopen !== undefined),
      )
    } finally {
      slot.settle()
    }
  }

  canFirstStartAsANormalConversation(row: RecordedSession): boolean {
    return (
      row.neverStarted &&
      aRowADeliveryCanStart(row) &&
      this.host.theServiceOf(row.sessionId) === null &&
      !this.host.deps().store.aLaunchWentUnnamed(row.sessionId)
    )
  }

  /**
   * ⚑ **D-017 · R10 — what was held for a conversation an earlier version replaced goes to the one
   * that took its place**, in order, with its authorship: each message ends in the old ledger —
   * `abandoned`, with the sentence that says where it went — and is held in the new one, which
   * sends it with whatever else it holds. ⛔ Never dropped: the old conversation will never run to
   * send it.
   *
   * ⛔ **Except a brief or a new brief**: a piece never changes owner, so the new conversation holds
   * none of the old one's pieces (`could_not_be_reopened`), and the message carrying one ends in the
   * old ledger with the sentence that says so; its giver — told the work could not be reopened —
   * gives it again or takes it back. ⚑ Handed on, it would be a piece the new conversation could
   * never reply about, and a second copy once its giver gave it again.
   *
   * ⛔ **D-029 · and except what this app held to tell it of its scheduled jobs**
   * ({@link letGoOfItsMissedJobs}): those jobs went with the old history, and the new conversation
   * never scheduled them.
   */
  private handWhatItHeldTo(old: string, next: HostedSession): void {
    const inThisRun = new Map((this.host.heldAtAStop().get(old) ?? []).map((one) => [one.id, one]))
    this.host.heldAtAStop().delete(old)
    let open: readonly WaitingMessage[]
    try {
      open = this.host.deps().store.messagesWaitingIn(old)
    } catch (error) {
      console.warn(`runtime host could not read what waited for ${old}: ${errorMessage(error)}`)
      open = []
    }
    let moved = 0
    const accepted = this.host.acceptedWithoutReceipt().get(old)
    for (const row of open) {
      if (accepted?.has(row.messageId)) continue
      const queued = inThisRun.get(row.messageId) ?? this.host.rebuiltFromItsRow(row)
      const work = queued.piece !== undefined
      const itsJobs = queued.authorship.appNotice === 'a-scheduled-job-that-will-not-run'
      this.host.appendIntoItsLedger(old, {
        type: 'message_unqueued',
        messageId: queued.id,
        reason: 'abandoned',
        // ⛔ **D-016 · commit 7 · R3 — a durable row names no conversation**: not its id (an agent is
        // named by the piece it owns) and not that piece's title (a name frozen into a row would
        // outlive a rename) — {@link whatToCallTheConversation}'s own rule.
        detail: work
          ? `this conversation could never be reopened, and the piece this message carried (${queued.label ?? queued.piece}) was not sent to the conversation that took its place: it is its giver's to give again or take back`
          : itsJobs
            ? ITS_JOB_MESSAGES_WERE_NOT_DELIVERED
            : 'this conversation could never be reopened, so it went to the conversation that took its place',
        text: queued.text,
        ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
        ...queued.authorship,
      })
      if (work || itsJobs) continue
      const held: QueuedMessage = {
        ...queued,
        // Failure receipts refer to the original queue ID across a historical move.
        id: queued.providerFailureHolder === undefined ? newQueuedMessageId() : queued.id,
        since: this.host.now(),
        text: this.wordsMovedTo(queued, next.id),
      }
      delete held.interrupting
      next.mailbox.push(held)
      this.host.publishOurs(next, {
        type: 'message_queued',
        messageId: held.id,
        kind: held.kind,
        text: held.text,
        ...(held.attachments.length > 0 ? { attachments: [...held.attachments] } : {}),
        ...held.authorship,
        // ⚑ **D-016 · commit 6 · R4 — the piece they drive, moved with them**: the old
        // conversation's, or one neither holds — never this one's, since a piece never changes
        // owner — so here they drive nothing.
        ...(held.drives === undefined ? {} : { drives: held.drives }),
        // ⚑ **F088 · and the piece they name**, so a start after a quit still says which.
        ...(held.about === undefined ? {} : { about: held.about }),
        ...(held.unansweredQuestion === undefined
          ? {}
          : { unansweredQuestion: held.unansweredQuestion }),
        ...(held.asks === undefined ? {} : { asks: held.asks }),
        ...(held.messageAct === undefined ? {} : { messageAct: held.messageAct }),
        ...(held.providerFailureHolder === undefined
          ? {}
          : { providerFailureHolder: held.providerFailureHolder }),
      })
      moved += 1
    }
    if (moved === 0) return
    this.host.publishStateIfChanged(next)
    this.host.flushQueued(next)
    this.host.theWorldMoved('work')
  }

  private wordsMovedTo(held: QueuedMessage, receiver: string): string {
    if (
      held.kind !== 'question' ||
      held.asks === undefined ||
      held.authorship.appNotice !== undefined
    ) {
      return held.text
    }
    const { asker, requestId } = held.asks
    try {
      const question = this.host.deps().store.questionsRaisedIn(asker).get(requestId)
      if (question?.raisedBy !== 'this-app' || question.passedUpFrom != null) return held.text
      return this.host.outboundQuestionWords(asker, receiver, { ...question, id: requestId })
    } catch (error) {
      console.warn(`Could not read question ${requestId} while moving it: ${errorMessage(error)}`)
      return held.text
    }
  }

  /**
   * ⚑ **D-017 · R1 — a conversation on its way out, or whose provider has just stopped, waited out**:
   * its pump, then its teardown — both bounded ({@link settleTeardown}).
   */
  private async whenItHasStopped(slot: SessionSlot): Promise<void> {
    const session = slot.session
    if (session !== null && session.closing === null && session.finalizing === null) {
      await this.host.settledWithin(session.pump, this.host.closeDrainTimeoutMs())
    }
    await this.host.settleTeardown(slot.id)
  }

  /**
   * ⚑ **D-017 · R5 — a person's window takes a conversation nobody spawned that runs with no
   * window** — one a message or an answer started. A person is unrestricted (HO-005), so their
   * Reopen, message or answer attaches it rather than meeting `held-by-nobody`. ⛔ Not one an agent
   * spawned: a person takes that over by their own gesture, as before.
   */
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null {
    if (window === null || !this.host.aPersonsWindowMayTakeIt(sessionId, window)) return null
    return this.host.attachHeldSession(sessionId, window, 'claim')
  }
}
