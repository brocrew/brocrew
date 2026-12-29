import type { RuntimeEventMessage, SessionLivenessMessage } from '../../shared/runtime-ipc'
import { THE_APP_DID_IT, type ActedBy } from '../../shared/who-did-it'
import { aWindowIsAsking } from './window-caller'

/** Where one session's events go. */
export interface RuntimeEventSink {
  /** Stable id of the surface that owns this sink, so a window's sessions can be torn down together. */
  readonly ownerId: string
  /**
   * Whether a person is behind the surface. claimSession copies it onto the slot
   * (ownerIsAPerson) and mayAnswerAsAHuman reads it there. Required, so every sink must decide.
   */
  readonly aPersonIsBehindIt: boolean
  /** False once the surface is gone; the host stops delivering rather than throwing into a dead window. */
  readonly alive: boolean
  send(message: RuntimeEventMessage): void
  /** Provider liveness — its own path, because the transition worth reporting is silence. */
  sendLiveness(message: SessionLivenessMessage): void
}

/**
 * The app acting with nobody asking. It passes mayControl and mayCommand but never
 * mayAnswerAsAHuman. A symbol, so nothing off the wire can spell it. Never an owner.
 */
export const THE_APP_ITSELF = Symbol('the app itself')

/** Who is asking: a surface's ownerId or THE_APP_ITSELF. */
export type CallerIdentity = Pick<RuntimeEventSink, 'ownerId'> & {
  /** {@link ofEveryAgent}. */
  readonly everyAgent?: true
}

export type Caller = CallerIdentity | typeof THE_APP_ITSELF

/**
 * The same caller pressing Stop now or Emergency stop, which stop every agent. What they write says
 * so: a message that waits in a conversation they stopped still goes after Resume.
 */
export function ofEveryAgent(by: Caller): Caller {
  return by === THE_APP_ITSELF ? by : { ownerId: by.ownerId, everyAgent: true }
}

/** What a stop's row keeps of {@link ofEveryAgent}. */
export const everyAgentIn = (by: Caller): { everyAgent?: true } =>
  by !== THE_APP_ITSELF && by.everyAgent ? { everyAgent: true } : {}

/** Is this caller the owner (or the app)? The attach paths use it to decide who gets a stream. */
export function mayControl(slot: { readonly ownerId: string | null }, by: Caller): boolean {
  return by === THE_APP_ITSELF || slot.ownerId === by.ownerId
}

/** A session may be claimed only when it has no owner. */
export function mayClaim(slot: { readonly ownerId: string | null }): boolean {
  return slot.ownerId === null
}

/** Only the owner can hand back, and only a session that started without a surface. */
export function mayHandBack(
  slot: { readonly ownerId: string | null; readonly bornWithoutASurface: boolean },
  by: CallerIdentity,
): boolean {
  return slot.ownerId === by.ownerId && slot.bornWithoutASurface
}

/**
 * Wider than mayControl: it also admits the caller the session is commanded by (commandedBy),
 * without giving it the stream or ending the session when it leaves.
 */
export function mayCommand(
  slot: { readonly ownerId: string | null; readonly commandedBy: string | null },
  by: Caller,
): boolean {
  if (by === THE_APP_ITSELF) return true
  return slot.ownerId === by.ownerId || slot.commandedBy === by.ownerId
}

/** Narrower than mayControl: refuses THE_APP_ITSELF and needs ownerIsAPerson on the slot. */
export function mayAnswerAsAHuman(
  slot: { readonly ownerId: string | null; readonly ownerIsAPerson: boolean },
  by: Caller,
): boolean {
  return by !== THE_APP_ITSELF && slot.ownerIsAPerson && slot.ownerId === by.ownerId
}

/** For a diagnostic line: who asked, in the same vocabulary `SessionSlot.ownerId` is written in. */
export function callerName(by: Caller): string {
  return by === THE_APP_ITSELF ? 'the app itself' : by.ownerId
}

/**
 * True only for a window's id (positive test), so a new kind of caller is never taken for a person.
 */
export function aPersonTypedIt(by: Caller): boolean {
  return by !== THE_APP_ITSELF && aWindowIsAsking(by.ownerId)
}

export function aPersonIsAsking(by: Caller): boolean {
  if (by === THE_APP_ITSELF) return false
  return aPersonTypedIt(by) || (by as Partial<RuntimeEventSink>).aPersonIsBehindIt === true
}

export function theSurfaceAsking(by: Caller): RuntimeEventSink | null {
  if (by === THE_APP_ITSELF) return null
  const sink = by as Partial<RuntimeEventSink>
  return typeof sink.send === 'function' && typeof sink.sendLiveness === 'function'
    ? (by as RuntimeEventSink)
    : null
}

/**
 * Derived from the caller alone, so no caller can claim an actor. Each arm is a positive test;
 * an unrecognised caller is 'a-caller-this-app-cannot-name'.
 */
export function whoDidIt(by: Caller): ActedBy {
  if (by === THE_APP_ITSELF) return THE_APP_DID_IT
  const speaking = sessionSpeakingAs(by)
  if (speaking !== null) return { who: 'an-agent', agent: speaking }
  if (aPersonTypedIt(by)) return { who: 'a-person' }
  return { who: 'a-caller-this-app-cannot-name' }
}

export const agentCallerId = (sessionId: string): string => `agent:${sessionId}`

/**
 * Decodes agentCallerId; null otherwise, including an empty suffix. Identifies, does not authorise.
 */
export function sessionSpeakingAs(by: Caller): string | null {
  if (typeof by !== 'object' || by === null) return null
  const ownerId: unknown = (by as { ownerId?: unknown }).ownerId
  if (typeof ownerId !== 'string' || !ownerId.startsWith('agent:')) return null
  const said = ownerId.slice('agent:'.length)
  return said.length === 0 ? null : said
}
