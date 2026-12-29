import {
  type Caller,
  theSurfaceAsking,
  sessionSpeakingAs,
  agentCallerId,
  THE_APP_ITSELF,
  type RuntimeEventSink,
} from '../conversation-caller'
import type { HandedPath } from '../../../shared/attachment-contracts'
import { AStartThatDidNotHappen } from '../session-unavailable'
import { THE_MESSAGE_WENT_TO_ITS_REPLACEMENT } from '../../restart-disposition'
import {
  type CreatedSession,
  type ResumedSession,
  type CreateSessionInput,
  type ConversationStartChoice,
  type RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import { hasSomethingToSend, NOTHING_TO_SEND } from '../../../shared/something-to-send'
import { recheckHandedPaths } from '../handed-path'
import { onItsWayOut, type SessionSlot } from './session-slot'
import { theProviderLostIt } from './reopens'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { aServerNotReached } from '@brobot2/runtime/remote'
import {
  aRowADeliveryCanStart,
  type RecordedSession,
  type WaitingMessage,
} from '../../db/session-store'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { NO_SURFACE } from './unclaimed-sessions'
import type { HostedSession } from './hosted-session'
import { ITS_JOB_MESSAGES_WERE_NOT_DELIVERED } from './wakes-and-restarts'
import { type QueuedMessage, newQueuedMessageId, rowOfHeldMessage } from '../queued-message'
import type { IntoItsLedger, Startable } from './deliveries'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { LaunchRegistry } from '../launch-registry'
import type { questionText } from '../question-rails'
import type { WordsPutTogether } from '../agents-words'
import type { Provider } from '@brobot2/shared'
import type { QueuedMessageEvent, ReopenedEvent } from '../../../shared/conversation-events'
import type { AdmittedSpawn } from '../spawn-rails'
import type { Launching } from './launching'
import type { ReopenAndAttach } from './reopen-and-attach'
import type { ReplacedConversations } from './replaced-conversations'

/** The live RuntimeHost state and operations these doors use. */
export interface DeliveryAndWindowHost {
  aPersonsWindowMayTakeIt(sessionId: string, window: RuntimeEventSink): boolean
  aRefusalAPersonReads(failed: unknown, id: string, reopening?: boolean): unknown
  acceptedWithoutReceipt(): Map<string, Set<string>>
  appendIntoItsLedger(sessionId: string, row: IntoItsLedger): boolean
  arrivals(): Map<string, Promise<void>>
  askAgainOnceItArrived(): Set<string>
  assertMayMessage(slot: SessionSlot, by: Caller): void
  attachHeldSession: ReopenAndAttach['attachHeldSession']
  cleanUpAFailedStart(slot: SessionSlot, error: unknown): Promise<void>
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
  ): WordsPutTogether
  profiles(provider?: Provider): string[]
  publishOurs(session: HostedSession, event: QueuedMessageEvent): void
  publishStateIfChanged(session: HostedSession): void
  rebuiltFromItsRow(row: WaitingMessage): QueuedMessage
  refusalTranslated(error: unknown, refused?: string): unknown
  refusalsTranslated<T>(run: () => T, reopening?: boolean): T
  replacedBy(): ReplacedConversations
  reserve: Launching['reserve']
  resumeSession(
    sessionId: string,
    sink: RuntimeEventSink | null,
    launchKey?: string | null,
    because?: ReopenedEvent['because'],
    page?: 'handed-on' | 'not-read',
    restoreArchive?: boolean,
    choice?: ConversationStartChoice,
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
  /** A start for the messages waiting in it failed: its conversation says why they wait. */
  sayWhyItsMessagesWait(sessionId: string, error: unknown): void
  /** A start could not reach the conversation's server: it is tried again once that is back. */
  startOnceItsServerIsBack(sessionId: string): void
  startupRepairs(): Set<string>
  stateMayHaveMoved(conversation: string): void
  tellGiverOfItsUnstartedBrief(
    holder: string,
    brief: Pick<WaitingMessage, 'kind' | 'piece' | 'rebrief'>,
    briefId: string,
    failure:
      'missing-session' | 'handoff-unconfirmed' | 'start-unconfirmed' | 'restart-unconfirmed',
    /** What the provider said when it refused the brief. */
    why?: string,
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

  deliverWhenItRuns<T>(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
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
      await onArrival
      const to = this.theOneInItsPlace(address)
      if (this.host.runsNow(to)) return atItsTurn(to, true)
      await railsFor(to)
      return atItsTurn(to, false)
    })
    return onArrival.then(
      () => inLine,
      (refused: unknown) => {
        void inLine.catch(() => undefined)
        throw refused
      },
    )
  }

  theOneInItsPlace(sessionId: string): string {
    return this.host.replacedBy().inItsPlace(sessionId)
  }

  tookItsPlace(sessionId: string): string | null {
    const now = this.theOneInItsPlace(sessionId)
    return now === sessionId ? null : now
  }

  theIdsItStandsFor(sessionId: string): readonly string[] {
    return [sessionId, ...this.theOnesItTookThePlaceOf(sessionId)]
  }

  private theOnesItTookThePlaceOf(sessionId: string): readonly string[] {
    return this.host.replacedBy().standingBehind(sessionId)
  }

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

  theParentInItsPlace(sessionId: string): string | null {
    const parent = this.host.deps().store.parentOf(sessionId)
    return parent === null ? null : this.theOneInItsPlace(parent)
  }

  afterWhatArrivedFirst<T>(sessionId: string, deliver: () => Promise<T>): Promise<T> {
    const ahead = this.host.arrivals().get(sessionId) ?? Promise.resolve()
    const mine = ahead.then(deliver)
    const settled = mine.then(
      () => undefined,
      () => undefined,
    )
    this.host.arrivals().set(sessionId, settled)
    this.host.stateMayHaveMoved(sessionId)
    void settled.then(() => {
      if (this.host.arrivals().get(sessionId) !== settled) return
      this.host.arrivals().delete(sessionId)
      this.host.stateMayHaveMoved(sessionId)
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
    const slot = this.host.slots().get(sessionId)
    const row = this.host.deps().store.recordedOne(sessionId)
    if (slot !== undefined) {
      if (by !== THE_APP_ITSELF) this.host.assertMayMessage(slot, by)
    } else if (row === null || this.host.startable(sessionId) === null) {
      throw new Error(`unknown session: ${sessionId}`)
    } else if (theSurfaceAsking(by) === null && !this.host.withinMessagingReach(sessionId, by)) {
      throw new Error(`unknown session: ${sessionId}`)
    }
    if (theSurfaceAsking(by) === null) return
    if (!hasSomethingToSend(text, attachments.length)) throw new Error(NOTHING_TO_SEND)
    const cwd = slot?.session?.cwd ?? row?.cwd ?? null
    if (cwd === null) return
    const handed = await recheckHandedPaths(attachments, cwd)
    if ('refusal' in handed) throw new Error(handed.refusal)
  }

  ensureRunning(
    sessionId: string,
    window: RuntimeEventSink | null,
    choice?: ConversationStartChoice,
  ): Promise<string> {
    if (this.host.startupRepairs().has(sessionId)) {
      return this.host
        .settleBeforeUse(sessionId)
        .then(() => this.ensureRunning(sessionId, window, choice))
    }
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
    const started = inFlight ?? this.startForADelivery(sessionId, window, choice)
    if (inFlight === undefined) {
      this.host.startsInFlight().set(sessionId, started)
      this.host.stateMayHaveMoved(sessionId)
      const done = (): void => {
        if (this.host.startsInFlight().get(sessionId) !== started) return
        this.host.startsInFlight().delete(sessionId)
        this.host.stateMayHaveMoved(sessionId)
      }
      void started.then(done, (error: unknown) => {
        done()
        if (aServerNotReached(error) !== null) this.host.startOnceItsServerIsBack(sessionId)
        this.host.sayWhyItsMessagesWait(sessionId, error)
      })
    }
    return started.then((ran) => {
      this.aPersonsWindowTakesIt(ran, window)
      return ran
    })
  }

  async startForADelivery(
    sessionId: string,
    window: RuntimeEventSink | null,
    choice?: ConversationStartChoice,
  ): Promise<string> {
    if (this.host.replacedBy().has(sessionId)) {
      const ran = await this.ensureRunning(this.theOneInItsPlace(sessionId), window, choice)
      const running = this.host.slots().get(ran)?.session ?? null
      if (running !== null) this.handWhatItHeldTo(sessionId, running)
      return ran
    }
    let slot = this.host.slots().get(sessionId)
    while (slot !== undefined && !this.host.runsNow(sessionId)) {
      if (slot.session === null && !onItsWayOut(slot)) await slot.arrived
      else await this.whenItHasStopped(slot)
      const now = this.host.slots().get(sessionId)
      if (now === slot && onItsWayOut(slot)) break
      slot = now
    }
    if (this.host.runsNow(sessionId)) return sessionId
    const headless = window === null && !this.host.startingForADeliveryWithNoWindow().has(sessionId)
    if (headless) this.host.startingForADeliveryWithNoWindow().add(sessionId)
    const marked = !this.host.startingForADelivery().has(sessionId)
    if (marked) this.host.startingForADelivery().add(sessionId)
    try {
      if (this.aServiceThatNeverStarted(sessionId)) {
        await this.startTheRecordedConversation(sessionId, window, undefined, choice)
      } else {
        await this.host.resumeSession(sessionId, window, null, undefined, 'not-read', false, choice)
      }
      return sessionId
    } catch (error) {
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
    choice?: ConversationStartChoice,
  ): Promise<CreatedSession> {
    const recorded = this.host.deps().store.recordedOne(conversation)
    const row = this.host.deps().store.findLive(conversation)
    if (recorded === null || row === null) throw new Error(`unknown session: ${conversation}`)
    if (this.host.deps().store.aLaunchWentUnnamed(conversation)) {
      throw new Error(`${conversation}'s first launch was cut before its provider named it`)
    }
    const profileId = row.profileId ?? DEFAULT_PROFILE_ID
    const named = row.model === null ? choice : undefined
    const model = row.model ?? named?.model
    const effort = named === undefined ? row.reasoningEffort : named.effort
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
          ...(model === undefined ? {} : { model }),
          ...(effort == null ? {} : { reasoningEffort: effort }),
          ...(named === undefined ? {} : { connectionId: named.connectionId }),
        },
        window ?? NO_SURFACE,
        profileId,
        this.host.profiles(),
        null,
        true,
      )
    } catch (error) {
      await this.host.cleanUpAFailedStart(slot, error)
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
        detail: work
          ? `this conversation could never be reopened, and the piece this message carried (${queued.label ?? queued.piece}) was not sent to the conversation that took its place: it is its giver's to give again or take back`
          : itsJobs
            ? ITS_JOB_MESSAGES_WERE_NOT_DELIVERED
            : THE_MESSAGE_WENT_TO_ITS_REPLACEMENT,
        text: queued.text,
        ...(queued.attachments.length > 0 ? { attachments: [...queued.attachments] } : {}),
        ...queued.authorship,
      })
      if (work || itsJobs) continue
      const words = this.wordsMovedTo(queued, next.id)
      const { agentsWords } = queued.authorship
      const held: QueuedMessage = {
        ...queued,
        // Failure receipts refer to the original queue ID across a historical move.
        id: queued.providerFailureHolder === undefined ? newQueuedMessageId() : queued.id,
        since: this.host.now(),
        ...(words !== null && {
          text: words.text,
          authorship: {
            ...queued.authorship,
            ...(agentsWords !== undefined && { agentsWords: words.agents }),
          },
        }),
      }
      delete held.interrupting
      next.mailbox.push(held)
      this.host.publishOurs(
        next,
        rowOfHeldMessage({
          id: held.id,
          kind: held.kind,
          text: held.text,
          since: held.since,
          attachments: held.attachments,
          authorship: held.authorship,
          drives: held.drives,
          about: held.about,
          unansweredQuestion: held.unansweredQuestion,
          asks: held.asks,
          messageAct: held.messageAct,
          pressed: held.pressed,
          providerFailureHolder: held.providerFailureHolder,
        }),
      )
      moved += 1
    }
    if (moved === 0) return
    this.host.publishStateIfChanged(next)
    this.host.flushQueued(next)
    this.host.theWorldMoved('work')
  }

  /** A question names who it goes to, so it is put anew; null leaves the words as they are. */
  private wordsMovedTo(held: QueuedMessage, receiver: string): WordsPutTogether | null {
    if (
      held.kind !== 'question' ||
      held.asks === undefined ||
      held.authorship.appNotice !== undefined
    ) {
      return null
    }
    const { asker, requestId } = held.asks
    try {
      const question = this.host.deps().store.questionsRaisedIn(asker).get(requestId)
      if (question?.raisedBy !== 'this-app' || question.passedUpFrom != null) return null
      return this.host.outboundQuestionWords(asker, receiver, { ...question, id: requestId })
    } catch (error) {
      console.warn(`Could not read question ${requestId} while moving it: ${errorMessage(error)}`)
      return null
    }
  }

  private async whenItHasStopped(slot: SessionSlot): Promise<void> {
    const session = slot.session
    if (session !== null && session.closing === null && session.finalizing === null) {
      await this.host.settledWithin(session.pump, this.host.closeDrainTimeoutMs())
    }
    await this.host.settleTeardown(slot.id)
  }

  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null {
    if (window === null || !this.host.aPersonsWindowMayTakeIt(sessionId, window)) return null
    return this.host.attachHeldSession(sessionId, window, 'claim')
  }
}
