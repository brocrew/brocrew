import type { RuntimeHostDeps } from '../host-dependencies'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { MailboxKind } from '../../../shared/conversation-events'
import type {
  ResumedSession,
  QueueOutcome,
  WordsKeptForItsStart,
} from '../../../shared/runtime-ipc'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type { SendRecipientState } from '../../../shared/tool-outcome'
import {
  THE_APP_ITSELF,
  aPersonIsAsking,
  theSurfaceAsking,
  sessionSpeakingAs,
  type RuntimeEventSink,
  type Caller,
} from '../conversation-caller'
import { recheckHandedPaths } from '../handed-path'
import { admitInterrupt } from '../interrupt-rails'
import type { FactsAQueueCarries } from '../message-records'
import { TurnInProgress } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { TurnOrigin } from '../turn-origin'
import { AStartAfterItsWordsWereKept } from './deliveries'
import type { HostedSession } from './hosted-session'
import type { SessionSlot } from './session-slot'
import { WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS } from './whose-words'
import { heldOrder, type PressStamp } from '../../../shared/mailbox'
import { randomUUID } from 'node:crypto'
import type { DeliveryAndWindow } from './delivery-and-window'
import type { QueuedDeliveries } from './queued-deliveries'
import type { ServiceStarts } from './service-starts'
import type { StopAsks } from './stop-asks'
import type { TurnGate } from './turn-gate'

type PersonPress = {
  readonly pressed: PressStamp
  readonly kind: 'send' | 'queue'
  preparing: boolean
}

/** What SendAndQueue reaches in RuntimeHost, each read only when called. */
interface SendAndQueueHost {
  interruptWaitMs(): number
  now(): number
  slots(): Map<string, SessionSlot>
  aPersonsWindowTakesIt(sessionId: string, window: RuntimeEventSink | null): ResumedSession | null
  aReopenCarriesIt(error: unknown, by: Caller, session: HostedSession): boolean
  askTheWorkToStop(session: HostedSession, by: Caller, reason?: string): Promise<void>
  assertCanTakeTurn: TurnGate['assertCanTakeTurn']
  compactBeforeTheNextInput(session: HostedSession): void
  deliverWhenItRuns: DeliveryAndWindow['deliverWhenItRuns']
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  flushQueued(session: HostedSession): void
  inLineWithItsRails: DeliveryAndWindow['inLineWithItsRails']
  itStoppedUnder(session: HostedSession): boolean
  keptUntilItStarts: ServiceStarts['keptUntilItStarts']
  messageDestination(address: string): string | null
  nonPersonStopRefusal(session: HostedSession, by: Caller): ReturnType<typeof admitInterrupt> | null
  noteUserCommand: StopAsks['noteUserCommand']
  originOf(by: Caller): TurnOrigin | null
  queueAs: QueuedDeliveries['queueAs']
  requireToMessage(sessionId: string, by: Caller, messageAct?: string): HostedSession
  runsNow(sessionId: string): boolean
  sayWhenTheStopGoesUnanswered(session: HostedSession, stopping: Promise<void>, by: Caller): void
  send(
    sessionId: string,
    text: string,
    by: Caller,
    attachments?: readonly HandedPath[],
    facts?: FactsAQueueCarries,
  ): Promise<WordsKeptForItsStart | void>
  stateMayHaveMoved(conversation: string): void
  stateOfARecordedMessage(owner: string, id: string): SendRecipientState
  takesADeliveryNow(sessionId: string): boolean
  tellWhoeverGaveTheWork(holder: string): void
  theOneInItsPlace(sessionId: string): string
  waitForIdle(session: HostedSession): Promise<void>
  whatTheseWordsAre: TurnGate['whatTheseWordsAre']
  settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean>
}

type SendAndQueueDeps = Pick<RuntimeHostDeps, 'store'>

/** The interrupting send and the held-message queue: what a person's words and an agent's words go through. */
export class SendAndQueue {
  constructor(
    private readonly readDeps: () => SendAndQueueDeps,
    private readonly host: SendAndQueueHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): SendAndQueueDeps {
    return this.readDeps()
  }

  async sendInterrupting(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[] = [],
  ): Promise<WordsKeptForItsStart | void> {
    const speaker = sessionSpeakingAs(by)
    const destination =
      speaker !== null && this.deps.store.recordedOne(speaker) !== null
        ? this.host.messageDestination(sessionId)
        : null
    const facts: FactsAQueueCarries =
      destination === null
        ? {}
        : { messageAct: `message_act_${randomUUID()}`, addressedAs: sessionId }
    const target = destination === null ? sessionId : this.host.theOneInItsPlace(destination)
    // When nothing runs, the words go through the ordinary wake and send.
    if (!this.host.runsNow(target) && (destination !== null || theSurfaceAsking(by) !== null)) {
      return this.host.send(target, text, by, attachments, facts)
    }
    const session = this.host.requireToMessage(target, by, facts.messageAct)
    const pressedOn = session.handle.status() === 'idle' ? null : session.turnsEnded
    session.holdingQueue += 1
    try {
      if (pressedOn === null) return await this.host.send(target, text, by, attachments, facts)
      try {
        await this.host.assertCanTakeTurn(session, 'send', {
          text,
          attached: attachments.length,
          from: this.host.originOf(by),
        })
      } catch (error) {
        if (!aPersonIsAsking(by) && !(error instanceof TurnInProgress)) throw error
        if (!this.host.aReopenCarriesIt(error, by, session)) throw error
        await this.host.whatTheseWordsAre(session, {
          text,
          attached: attachments.length,
          from: this.host.originOf(by),
        })
      }
      // Check paths before killing the running turn so refusals leave it untouched.
      const chosen = await recheckHandedPaths(attachments, session.cwd)
      if ('refusal' in chosen) throw new Error(chosen.refusal)
      const itsTurnRuns = (): boolean =>
        session.turnsEnded === pressedOn && session.handle.status() !== 'idle'
      if (itsTurnRuns()) {
        const refusal = this.host.nonPersonStopRefusal(session, by)
        if (refusal !== null) throw new Error(refusal.reason)
      }
      const held = await this.host.queueAs(
        session.id,
        text,
        by,
        attachments,
        'work',
        facts,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        'with-what-waits',
      )
      this.host.noteUserCommand(session.id, 'interrupted_to_send', by)
      if (itsTurnRuns()) await this.stopThe(session, by)
      // A provider that retired instead hands the held words on to its next start: started here, so
      // the press is answered as a send to a stopped conversation is, a failed start included.
      if (held.outcome === 'queued' && this.host.itStoppedUnder(session)) {
        try {
          await this.host.ensureRunning(session.id, theSurfaceAsking(by))
        } catch (error) {
          return { kept: { messageId: held.messageId, why: errorMessage(error) } }
        }
        await this.host
          .slots()
          .get(session.id)
          ?.session?.flushing?.catch(() => undefined)
        return
      }
    } finally {
      session.holdingQueue -= 1
      this.host.stateMayHaveMoved(session.id)
      this.host.compactBeforeTheNextInput(session)
      this.host.flushQueued(session)
      if (session.holdingQueue === 0) this.host.tellWhoeverGaveTheWork(session.id)
    }
    await session.flushing?.catch(() => undefined)
  }

  private async stopThe(session: HostedSession, by: Caller): Promise<void> {
    const asked = this.host.askTheWorkToStop(session, by)
    this.host.sayWhenTheStopGoesUnanswered(session, asked, by)
    asked.catch((error: unknown) => {
      console.warn(`runtime session ${session.id} failed to interrupt: ${errorMessage(error)}`)
    })
    await this.host.settledWithin(asked, this.host.interruptWaitMs())
    if (this.host.itStoppedUnder(session)) return
    // The interrupt acknowledgement can precede the end of the turn.
    await this.host.waitForIdle(session)
  }

  queueMessage(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[] = [],
    kind: MailboxKind = 'work',
    facts: FactsAQueueCarries = {},
    says: AgentMessageKind = WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
    onRecipient?: (recipient: string) => void,
  ): Promise<QueueOutcome> {
    return this.withAPersonPress(sessionId, by, 'queue', (pressed) =>
      this.queueNow(sessionId, text, by, attachments, kind, facts, says, onRecipient, pressed),
    )
  }

  /** A person's Send and Queue presses share one held order across asynchronous preparation. */
  async withAPersonPress<T>(
    sessionId: string,
    by: Caller,
    kind: PersonPress['kind'],
    deliver: (pressed?: PressStamp) => Promise<T>,
  ): Promise<T> {
    if (!aPersonIsAsking(by)) return deliver()
    const pressed = this.stampAPress(sessionId)
    const press = { pressed, kind, preparing: true }
    this.unsettledPresses.set(sessionId, [...(this.unsettledPresses.get(sessionId) ?? []), press])
    try {
      return await deliver(pressed)
    } finally {
      const left = (this.unsettledPresses.get(sessionId) ?? []).filter((one) => one !== press)
      if (left.length === 0) this.unsettledPresses.delete(sessionId)
      else this.unsettledPresses.set(sessionId, left)
      const session = this.host.slots().get(this.host.theOneInItsPlace(sessionId))?.session
      if (session?.passedOverAPress === true) this.host.flushQueued(session)
    }
  }

  /** Per conversation, a person's presses not yet held, sent or refused. */
  private readonly unsettledPresses = new Map<string, readonly PersonPress[]>()
  private presses = 0

  /** Whether a press made before `pressed` is not yet held, sent or refused. */
  anEarlierPressIsUnsettled(
    conversation: string,
    pressed: PressStamp,
    kind?: PersonPress['kind'],
  ): boolean {
    return this.unsettledPressesOf(conversation).some(
      (one) =>
        (kind === undefined || (one.kind === kind && one.preparing)) &&
        heldOrder({ pressed: one.pressed, since: one.pressed.at }, { pressed, since: pressed.at }) <
          0,
    )
  }

  aPressReachedHandoff(conversation: string, pressed: PressStamp | undefined): void {
    const press = this.unsettledPressesOf(conversation).find((one) => one.pressed === pressed)
    if (press !== undefined) press.preparing = false
  }

  /** Presses made to this conversation, or to one it took the place of. */
  private unsettledPressesOf(conversation: string): PersonPress[] {
    const itself = this.host.theOneInItsPlace(conversation)
    return [...this.unsettledPresses].flatMap(([address, presses]) =>
      this.host.theOneInItsPlace(address) === itself ? presses : [],
    )
  }

  /** Never before anything already held there, so a clock set back cannot put a press ahead. */
  stampAPress(conversation: string): PressStamp {
    const held = this.host.slots().get(this.host.theOneInItsPlace(conversation))?.session?.mailbox
    const newest = Math.max(
      0,
      ...(held ?? []).map((one) => one.pressed?.at ?? one.since),
      ...this.unsettledPressesOf(conversation).map((one) => one.pressed.at),
    )
    return { at: Math.max(this.host.now(), newest), n: ++this.presses }
  }

  private queueNow(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    onRecipient?: (recipient: string) => void,
    pressed?: PressStamp,
  ): Promise<QueueOutcome> {
    let now: boolean
    try {
      now = this.host.takesADeliveryNow(sessionId)
    } catch (error) {
      return Promise.reject(error)
    }
    const into = (to: string, onAStop?: (to: string) => Promise<QueueOutcome>) =>
      this.host.queueAs(
        to,
        text,
        by,
        attachments,
        kind,
        facts,
        says,
        'as-it-finds-it',
        onAStop,
        pressed,
      )
    const startedThenHandedOver = (address: string): Promise<QueueOutcome> =>
      this.host.deliverWhenItRuns(
        address,
        text,
        by,
        attachments,
        (to) => {
          onRecipient?.(to)
          return into(to)
        },
        facts.messageAct,
      )
    if (now) return into(sessionId, startedThenHandedOver)
    if (by !== THE_APP_ITSELF) return startedThenHandedOver(sessionId)
    return this.keepThenStart(
      sessionId,
      text,
      by,
      attachments,
      kind,
      facts,
      says,
      into,
      onRecipient,
    )
  }

  keepThenStart(
    address: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    straightIn: (to: string) => Promise<QueueOutcome>,
    onRecipient?: (recipient: string) => void,
  ): Promise<QueueOutcome> {
    const window = theSurfaceAsking(by)
    return this.host.inLineWithItsRails(
      address,
      text,
      by,
      attachments,
      facts.messageAct,
      async (to, runs) => {
        onRecipient?.(to)
        if (runs) {
          this.host.aPersonsWindowTakesIt(to, window)
          return straightIn(to)
        }
        const kept = await this.host.keptUntilItStarts(to, text, facts, kind, {
          by,
          says,
          attachments,
        })
        try {
          await this.host.ensureRunning(to, window)
        } catch (error) {
          throw new AStartAfterItsWordsWereKept(to, kept.messageId, error)
        }
        await this.host
          .slots()
          .get(to)
          ?.session?.flushing?.catch(() => undefined)
        return this.host.stateOfARecordedMessage(to, kept.messageId).kind === 'started'
          ? { outcome: 'sent' }
          : { outcome: 'queued', messageId: kept.messageId }
      },
    )
  }
}
