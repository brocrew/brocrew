import {
  type Caller,
  aPersonTypedIt,
  type RuntimeEventSink,
  mayControl,
  callerName,
  mayCommand,
  mayAnswerAsAHuman,
} from '../conversation-caller'
import type { HostedSession } from './hosted-session'
import { type SessionSlot, onItsWayOut } from './session-slot'
import { SessionStillStarting, SessionUnavailable } from '../session-unavailable'
import { ownerName } from './whose-words'
import { REQUEST_IS_OPEN, permissionShaped } from '../../../shared/questions'
import type { ProviderAnswerAck } from '../../../shared/runtime-ipc'
import { NO_LONGER_WAITING } from './server-requests'
import type { RequestOnlyAPersonCanSettle } from '../../../shared/question-contracts'
import type { PieceRow } from '../../../shared/task-contracts'
import type { SessionStore } from '../../db/session-store'

/** What CallerGates reaches in RuntimeHost, each read only when called. */
interface CallerGatesHost {
  slots(): ReadonlyMap<string, SessionSlot>
  commandedNow(target: { readonly ownerId: string | null; readonly commandedBy: string | null }): {
    readonly ownerId: string | null
    readonly commandedBy: string | null
  }
  refusalTranslated(error: unknown, refused?: string): unknown
  thePieceItIsOnFor(service: string, by: Caller): PieceRow | null
  withinMessagingReach(sessionId: string, by: Caller, me?: string | null): boolean
}

type CallerGatesDeps = { readonly store: Pick<SessionStore, 'routedRequestsOf'> }

/** Whether a caller may control, command, message or answer a conversation, and its live session. */
export class CallerGates {
  constructor(
    private readonly readDeps: () => CallerGatesDeps,
    private readonly host: CallerGatesHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): CallerGatesDeps {
    return this.readDeps()
  }

  require(sessionId: string, by: Caller): HostedSession {
    return this.sessionFor(sessionId, (slot) => this.assertMayControl(slot, by))
  }

  requireToCommand(sessionId: string, by: Caller): HostedSession {
    return this.sessionFor(sessionId, (slot) => this.assertMayCommand(slot, by))
  }

  requireToMessage(sessionId: string, by: Caller, messageAct?: string): HostedSession {
    return this.sessionFor(sessionId, (slot) => {
      if (messageAct === undefined) this.assertMayMessage(slot, by)
    })
  }

  requireToAnswer(sessionId: string, by: Caller, requestId: string): HostedSession {
    return this.sessionFor(sessionId, (slot) => this.assertMayAnswer(slot, by, requestId))
  }

  sessionFor(sessionId: string, gate: (slot: SessionSlot) => void): HostedSession {
    const slot = this.host.slots().get(sessionId)
    if (!slot) throw new Error(`unknown session: ${sessionId}`)
    gate(slot)
    // A reserved-but-not-yet-registered session is a real state now (062), and saying "unknown"
    // for it would send whoever reads it looking for a session that had been lost rather than one
    // that has not opened yet.
    if (slot.session === null)
      throw new SessionStillStarting(`session is still starting: ${sessionId}`, onItsWayOut(slot))
    return slot.session
  }

  /** Person windows can command any conversation without changing its stream owner. */
  assertMayControl(slot: SessionSlot, by: Caller): void {
    if (
      (aPersonTypedIt(by) && (by as RuntimeEventSink).aPersonIsBehindIt === true) ||
      mayControl(slot, by)
    )
      return
    throw this.host.refusalTranslated(
      new SessionUnavailable(
        slot.ownerId === null ? 'held-by-nobody' : 'not-yours',
        `session ${slot.id} is held for ${ownerName(slot.ownerId)}, and ${callerName(by)} asked to control it`,
      ),
      'act on a session',
    )
  }

  private assertMayCommand(slot: SessionSlot, by: Caller): void {
    if (mayCommand(this.host.commandedNow(slot), by)) return
    this.assertMayControl(slot, by)
  }

  /**
   * Refuse words aimed at a conversation this caller may not reach (431).
   *
   * ⛔ **It borrows {@link assertMayControl}'s refusal for {@link assertMayCommand}'s reason, and
   * the borrow is still exact**: {@link withinMessagingReach} admits everything `mayCommand` admits,
   * so a caller that fails the wider question fails both narrower ones and the line below always
   * throws. ⚑ A stranger is told the same thing whether it tried to send, to message or to close.
   */
  assertMayMessage(slot: SessionSlot, by: Caller): void {
    if (this.host.withinMessagingReach(slot.id, by)) return
    if (this.host.thePieceItIsOnFor(slot.id, by) !== null) return
    this.assertMayControl(slot, by)
  }

  private assertMayAnswer(slot: SessionSlot, by: Caller, requestId: string): void {
    if (
      (aPersonTypedIt(by) && (by as RuntimeEventSink).aPersonIsBehindIt === true) ||
      this.aPersonAnswersWhereNobodyHolds(slot, requestId, by)
    )
      return
    if (mayAnswerAsAHuman(slot, by)) return
    if (!mayCommand(this.host.commandedNow(slot), by)) this.assertMayControl(slot, by)
    throw this.host.refusalTranslated(
      new SessionUnavailable(
        'a-person-must-answer',
        `session ${slot.id} is held for ${ownerName(slot.ownerId)}, and ${callerName(by)} asked ` +
          'to answer for a person',
      ),
      'answer for a person',
    )
  }

  private aPersonAnswersWhereNobodyHolds(
    slot: SessionSlot,
    requestId: string,
    by: Caller,
  ): boolean {
    const request = this.aPersonsRequestNobodyHolds(slot, requestId, by)
    return request !== undefined && REQUEST_IS_OPEN[request.state]
  }

  aPersonsAnswerComesTooLate(
    sessionId: string,
    requestId: string,
    by: Caller,
  ): ProviderAnswerAck | null {
    const slot = this.host.slots().get(sessionId)
    const request =
      slot === undefined ? undefined : this.aPersonsRequestNobodyHolds(slot, requestId, by)
    if (request === undefined || REQUEST_IS_OPEN[request.state]) return null
    return { outcome: 'refused', reason: NO_LONGER_WAITING, stillOpen: false }
  }

  /**
   * The request a window's person asks to answer, where it is a person's and no window holds it.
   * Never for the conversation's commander: whoever gives it work does not decide what it may do.
   */
  private aPersonsRequestNobodyHolds(
    slot: SessionSlot,
    requestId: string,
    by: Caller,
  ): RequestOnlyAPersonCanSettle | undefined {
    if (slot.ownerId !== null || !aPersonTypedIt(by)) return undefined
    if (mayCommand(this.host.commandedNow(slot), by)) return undefined
    return permissionShaped(this.deps.store.routedRequestsOf(slot.id))
      .filter((request) => request.requestId === requestId)
      .at(-1)
  }
}
