import type { MoveOffer } from '../../../shared/move-contracts'
import { type Provider } from '@brobot2/shared'
import { type Launch } from '../launch-registry'
import type { ActionAsked } from '../../../shared/question-contracts'
import type { UserInputQuestion } from '@brobot2/runtime'
import type { SendReceipt } from '../../../shared/tool-outcome'
import { type HostedSession } from './hosted-session'

interface SessionSlot {
  readonly id: string
  /** Fixed before the launch awaits, so provider-specific gives share only their own reservation. */
  readonly provider: Provider | null
  readonly keyChange: number
  /** Set once the start has chosen what it runs on. */
  connectionId?: string
  ownerId: string | null
  ownerIsAPerson: boolean
  readonly bornWithoutASurface: boolean
  readonly aDeliveryStartedItWithNoWindow: boolean
  readonly startedFrom: string | null
  readonly profileId: string | null
  readonly commandedBy: string | null
  readonly spawnedBy: string | null
  /**
   * When this slot was reserved, epoch ms — so a refusal can say HOW LONG (100).
   *
   * Only `starting` exposes this timestamp. A second gesture can report how long the launch has been pending, helping the person decide whether to keep waiting.
   *
   * ⚠️ It is no longer the phase with **no way out** (102): {@link DEFAULT_LAUNCH_TIMEOUT_MS} ends
   * a launch that cannot complete, and {@link RuntimeHost.cancelLaunch} lets the user end it first.
   */
  readonly since: number
  readonly launchKey: string | null
  phase: SlotPhase
  readonly launch: Launch
  /** The registered session; null for the whole `starting` phase. */
  session: HostedSession | null
  /**
   * Settles when the start or resume that reserved this slot has FINISHED — registered, refused, or
   * handed back. It is what shutdown waits on to know there is no provider still on its way.
   */
  readonly arrived: Promise<void>
  /** Called by the reserver on every exit path, in a `finally`. */
  readonly settle: () => void
}

type SlotPhase = 'starting' | 'live' | 'closing'

interface TheWordsOfAQuestion {
  readonly move?: MoveOffer
  /** It asked a person to do something, with these files (`request_action`). */
  readonly action?: ActionAsked
  readonly asked: string
  readonly piece: string | null
  readonly parts: readonly string[]
  readonly prompt: string
  readonly files?: SendReceipt['attachments']
  readonly questions: readonly UserInputQuestion[]
}

function onItsWayOut(slot: SessionSlot): boolean {
  if (slot.phase === 'closing') return true
  const session = slot.session
  return (
    session !== null &&
    (session.closing !== null ||
      session.finalizing !== null ||
      session.handle.isRetiring?.() === true)
  )
}

function stillStarting(slot: SessionSlot): boolean {
  return slot.session === null && !onItsWayOut(slot)
}

/**
 * A start this app makes for someone's words (in flight, reserved, owned by no window) with no
 * provider yet: a person's Stop closes it at once, as a window's Stop closes a launch it made.
 */
function aStartAPersonMayStop(slot: SessionSlot | undefined, inFlight: boolean): boolean {
  return inFlight && slot !== undefined && slot.ownerId === null && stillStarting(slot)
}

export {
  aStartAPersonMayStop,
  onItsWayOut,
  type SessionSlot,
  stillStarting,
  type TheWordsOfAQuestion,
}
