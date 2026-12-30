import type { LaunchRegistry } from '../launch-registry'
import type {
  ConversationProviderBlock,
  SessionLiveness,
  SignInWait,
} from '../../../shared/runtime-ipc'
import { type CurrentFact, CurrentProviderLimitFacts } from '../current-provider-limit-facts'
import type { HostedSession } from './hosted-session'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import type { LedgerWalk } from '../../../shared/question-contracts'
import type { LimitsDisplayAnswer } from '../../../shared/limits-display'
import {
  type LimitsWriterStamp,
  completeCanonicalLimits,
  freshLimitsSnapshot,
  type LimitsReadInput,
  type LimitsReadResult,
  WindowReadUnavailable,
} from '../../database/index'
import type { Provider } from '@brobot2/shared'
import type { ProviderLimitAccountLife, ProviderLimitSeen } from '../../../shared/provider-limit'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { type ProviderLimitDisclosure, whatHeldWordsWaitFor } from '../session-disclosures'
import { type ReadingInUse, limitsOfTheAccountInUse } from '../../usage-readings/limits-in-use'
import type { RuntimeHostDeps } from '../host-dependencies'
import { type SessionSlot, onItsWayOut } from './session-slot'
import { aPersonsOwn } from './whose-words'
import { isRunnableHeldMessage } from './deliveries'
import { limitsForDisplay } from '../../usage-readings/limit-meaning'
import { queuedDisclosure } from '../queued-message'

/** What ProviderLimitReads reaches in RuntimeHost, each read only when called. */
interface ProviderLimitReadsHost {
  launches(): LaunchRegistry
  providerLimitFacts(): CurrentProviderLimitFacts
  providerLimitLives(): Map<string, { readonly provider: Provider; readonly life: object }>
  providerBlockSaid(): Map<string, string>
  signInChangedAt(): Map<Provider, number>
  slots(): Map<string, SessionSlot>
  startsInFlight(): Map<string, Promise<string>>
  arrivals(): Map<string, Promise<void>>
  now(): number
  /** Whether the person paused every conversation. */
  paused(): boolean
  providerLimitEpoch: number
  providerLimitExpiry: ReturnType<typeof setTimeout> | null
  forAPerson<T>(name: string, compose: () => T, complete?: (value: T) => boolean): T
  instructionAsksNow(): readonly InstructionAskWaiting[]
  isCurrentLife(session: HostedSession): boolean
  limitAccountOf(conversation: string, at: number): string | null
  limitAccountSnapshot(): ProviderLimitAccountLife[] | undefined
  moveTheListing(): void
  prepareProviderLimitFacts(
    walk: LedgerWalk<ProviderLimitSeen>,
    at: number,
    epoch: number,
    confirmedThrough?: number,
  ): void
  publishStateIfChanged(session: HostedSession): void
  startsATurn(sessionId: string, held: HostedSession['mailbox']): boolean
  stateMayHaveMoved(conversation: string): void
  usageInUse(): Record<Provider, ReadingInUse[]>
  whatItsSignInWaitsFor(session: HostedSession): SignInWait | null
}

type ProviderLimitReadsDeps = Pick<RuntimeHostDeps, 'limitsReader' | 'limitsWriterStamp' | 'store'>

/** The provider-limit facts and disclosures, and the reads a person's queue and windows make. */
export class ProviderLimitReads {
  constructor(
    private readonly readDeps: () => ProviderLimitReadsDeps,
    private readonly host: ProviderLimitReadsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ProviderLimitReadsDeps {
    return this.readDeps()
  }

  private providerLimitsPrepared = false
  private providerLimitsPublicationAsked = false
  private providerLimitsAllMoved = false
  private readonly providerLimitsMoved = new Set<string>()
  private providerLimitsPreparationPending = false
  private providerLimitsOperation = 0
  private readonly providerLimitHistoryDeadlines = new WeakMap<object, number>()

  prepareInitialProviderLimitFacts(): void {
    if (
      this.providerLimitsPrepared ||
      this.providerLimitsPreparationPending ||
      this.host.launches().closed
    )
      return
    if (this.deps.limitsReader === undefined) return
    this.providerLimitsPreparationPending = true
    void this.readLimitsDisplay().finally(() => {
      this.providerLimitsPreparationPending = false
    })
  }

  acceptWorkerProviderLimits(
    input: LimitsReadInput,
    result: LimitsReadResult,
    token: unknown,
  ): void {
    const scope = this.deps.limitsReader?.scope
    if (
      this.host.launches().closed ||
      scope === undefined ||
      input.operation !== result.operation ||
      input.databaseEpoch !== scope.databaseEpoch ||
      input.signInEpoch !== scope.signInEpoch ||
      result.databaseEpoch !== scope.databaseEpoch ||
      result.signInEpoch !== scope.signInEpoch ||
      result.operation <= this.providerLimitsOperation
    )
      return
    this.providerLimitsOperation = result.operation
    if (!completeCanonicalLimits(result)) return
    const now = this.host.now()
    if (
      !Number.isFinite(now) ||
      result.snapshotPinStartedAt > result.evaluatedAt ||
      result.evaluatedAt > result.readFinishedAt ||
      result.readFinishedAt > now
    )
      return
    const retired = this.host
      .providerLimitFacts()
      .retireUnsupportedHistory(result.canonical, result.snapshotPinStartedAt, result.evaluatedAt)
    if (retired) {
      this.armProviderLimitExpiry()
      this.publishProviderLimitFactsSoon()
    }
    const proof = token as
      { readonly epoch: number; readonly stamp: LimitsWriterStamp | null } | undefined
    if (proof === undefined || proof.epoch !== this.host.providerLimitEpoch) return
    const after = this.deps.limitsWriterStamp?.() ?? null
    if (!freshLimitsSnapshot(input, result, proof.stamp, after)) return
    this.host.prepareProviderLimitFacts(result.canonical, result.evaluatedAt, proof.epoch)
  }

  prepareProviderLimitFacts(
    walk: LedgerWalk<ProviderLimitSeen>,
    at: number,
    epoch: number,
    confirmedThrough?: number,
  ): void {
    if (epoch !== this.host.providerLimitEpoch || this.host.launches().closed) return
    this.providerLimitsPrepared = true
    const changed = this.host
      .providerLimitFacts()
      .prepare(walk, at, confirmedThrough ?? (() => this.host.now()))
    this.armProviderLimitExpiry()
    if (changed) this.publishProviderLimitFactsSoon()
  }

  invalidateProviderLimitFacts(because: 'unreadable' | 'to-be-read-again' = 'unreadable'): void {
    this.host.providerLimitEpoch++
    if (because === 'unreadable') this.host.providerLimitFacts().invalidate()
    else this.host.providerLimitFacts().toBeReadAgain()
    this.armProviderLimitExpiry()
    this.publishProviderLimitFactsSoon()
  }

  armProviderLimitExpiry(): void {
    if (this.host.providerLimitExpiry !== null) clearTimeout(this.host.providerLimitExpiry)
    this.host.providerLimitExpiry = null
    if (this.host.launches().closed) return
    const now = this.host.now()
    const elapsed = performance.now()
    if (!Number.isFinite(now) || !Number.isFinite(elapsed)) {
      this.host.providerLimitFacts().retireHistory()
      return
    }
    const histories = this.host
      .providerLimitFacts()
      .historyExpirations()
      .map((history) => {
        let due = this.providerLimitHistoryDeadlines.get(history.value)
        if (due === undefined) {
          due = elapsed + Math.max(0, history.at - now)
          this.providerLimitHistoryDeadlines.set(history.value, due)
        }
        return { ...history, due }
      })
    const at = this.host.providerLimitFacts().nextChange(now)
    const delay = Math.min(
      at === null ? Infinity : at - now,
      ...histories.map((history) => Math.max(0, history.due - elapsed)),
      2_147_483_647,
    )
    if (at === null && histories.length === 0) return
    const timer = setTimeout(() => {
      if (this.host.providerLimitExpiry !== timer) return
      this.host.providerLimitExpiry = null
      const finished = performance.now()
      for (const history of histories) {
        if (!Number.isFinite(finished) || finished >= history.due) history.retire()
      }
      this.host.providerLimitFacts().expire(this.host.now())
      this.publishProviderLimitFactsSoon()
      this.armProviderLimitExpiry()
    }, delay)
    this.host.providerLimitExpiry = timer
    this.host.providerLimitExpiry.unref?.()
  }

  providerBlockDisclosure(
    conversation: string,
    provider = this.host.providerLimitLives().get(conversation)?.provider,
  ): Pick<SessionLiveness, 'providerBlock' | 'providerBlockStatus' | 'providerBlockLastKnown'> {
    const slot = this.host.slots().get(conversation)
    const session = slot?.session ?? null
    const life =
      session === null || !this.host.isCurrentLife(session) || onItsWayOut(slot!)
        ? null
        : (this.host.providerLimitLives().get(conversation)?.life ?? null)
    const active =
      this.host.startsInFlight().has(conversation) ||
      this.host.arrivals().has(conversation) ||
      (slot !== undefined &&
        !onItsWayOut(slot) &&
        (session === null ||
          session.handle.status() === 'working' ||
          session.handle.status() === 'waiting_permission'))
    const held = life === null ? null : this.theLimitItsMessagesWaitFor(session!)
    const fact: CurrentFact<ConversationProviderBlock> =
      provider === undefined || held !== null
        ? { status: 'current', value: held }
        : this.host
            .providerLimitFacts()
            .block(
              conversation,
              life,
              provider,
              active,
              life !== null && session!.mailbox.some((one) => !aPersonsOwn(one)),
              this.host.now(),
            )
    const history =
      provider === undefined ||
      session === null ||
      !this.host.isCurrentLife(session) ||
      onItsWayOut(slot!)
        ? null
        : this.host
            .providerLimitFacts()
            .lastKnown(conversation, life, provider, active, this.host.now())
    return fact.status === 'unavailable'
      ? { providerBlockStatus: 'unavailable', providerBlockLastKnown: history }
      : {
          providerBlockStatus: 'current',
          providerBlock: fact.value,
          providerBlockLastKnown: history,
        }
  }

  /** The limit an idle conversation's automatic messages wait for, as each of them says. */
  private theLimitItsMessagesWaitFor(session: HostedSession): ConversationProviderBlock | null {
    const waiting = session.mailbox.filter((one) => !aPersonsOwn(one))
    if (
      waiting.length === 0 ||
      session.handle.status() !== 'idle' ||
      this.host.whatItsSignInWaitsFor(session) !== null
    )
      return null
    const until = session.itsLimitHoldsUntil
    const runnable = session.mailbox.filter(isRunnableHeldMessage)
    if (
      until !== undefined &&
      waiting.some(isRunnableHeldMessage) &&
      this.host.startsATurn(session.id, runnable)
    )
      return { provider: session.provider, resetsAt: until }
    // Refused without an end: it goes once its account takes work again, never by itself.
    return waiting.some((one) => one.retryAfterUsageRefusal !== undefined)
      ? { provider: session.provider, resetsAt: null }
      : null
  }

  providerLimitDisclosures(
    session: HostedSession,
    queued = queuedDisclosure(session.mailbox, whatHeldWordsWaitFor(session)),
  ): ProviderLimitDisclosure {
    const now = this.host.now()
    const origins = new Map(session.mailbox.map((message) => [message.id, aPersonsOwn(message)]))
    const current =
      this.host.isCurrentLife(session) && !onItsWayOut(this.host.slots().get(session.id)!)
    // Words that otherwise start a turn, and start none here, go with the next message.
    const runnable = session.mailbox.filter(isRunnableHeldMessage)
    const withTheNext = new Set(
      this.host.startsATurn(session.id, runnable) ? [] : runnable.map(({ id }) => id),
    )
    const refused = new Set(
      session.mailbox.flatMap((held) =>
        held.retryAfterUsageRefusal === undefined ? [] : [held.id],
      ),
    )
    // One already on its way, while its provider refreshes plugins for it, may go in spite of a pause.
    const onItsWay = new Set(
      session.mailbox.flatMap((held) => (held.sendInProgress === true ? [held.id] : [])),
    )
    const signIn = current ? this.host.whatItsSignInWaitsFor(session) : null
    // Held at the last try, it waits until the next one, whatever is read of the limits meanwhile.
    const heldUntil =
      current && session.handle.status() === 'idle' ? session.itsLimitHoldsUntil : undefined
    const limitUntil = (resetsAt: number | null) => ({
      holdReasonStatus: 'current' as const,
      holdReason: { is: 'provider-limit' as const, provider: session.provider, resetsAt },
    })
    return {
      ...(current
        ? this.providerBlockDisclosure(session.id, session.provider)
        : {
            providerBlockStatus: 'current' as const,
            providerBlock: null,
            providerBlockLastKnown: null,
          }),
      queued: queued.map((row) => {
        if (withTheNext.has(row.id))
          return {
            ...row,
            holdReasonStatus: 'current' as const,
            holdReason: null,
            withTheNextMessage: true as const,
          }
        const person = origins.get(row.id)
        const fact =
          !current || person === undefined
            ? ({ status: 'unavailable' } as const)
            : this.host
                .providerLimitFacts()
                .hold(session.provider, person, now, this.host.limitAccountOf(session.id, now))
        const held = {
          ...row,
          ...(this.host.paused() && !onItsWay.has(row.id) ? { paused: true as const } : {}),
          ...(signIn === null ? {} : { waitsForItsSignIn: signIn }),
        }
        // Its provider refused it for a limit without saying when that ends.
        if (refused.has(row.id)) return { ...held, ...limitUntil(null) }
        if (person === false && heldUntil !== undefined)
          return { ...held, ...limitUntil(heldUntil) }
        return fact.status === 'unavailable'
          ? { ...held, holdReasonStatus: 'unavailable' as const }
          : { ...held, holdReasonStatus: 'current' as const, holdReason: fact.value }
      }),
    }
  }

  publishProviderLimitFactsSoon(conversation?: string): void {
    this.host.moveTheListing()
    if (conversation === undefined) this.providerLimitsAllMoved = true
    else this.providerLimitsMoved.add(conversation)
    if (this.providerLimitsPublicationAsked || this.host.launches().closed) return
    this.providerLimitsPublicationAsked = true
    setImmediate(() => {
      this.providerLimitsPublicationAsked = false
      const changed = this.providerLimitsAllMoved
        ? [...this.host.providerLimitLives().keys()]
        : [...this.providerLimitsMoved]
      this.providerLimitsAllMoved = false
      this.providerLimitsMoved.clear()
      if (this.host.launches().closed) return
      this.armProviderLimitExpiry()
      for (const conversation of changed) {
        if (
          this.host.providerBlockSaid().get(conversation) !==
          JSON.stringify(this.providerBlockDisclosure(conversation))
        )
          this.host.stateMayHaveMoved(conversation)
        const session = this.host.slots().get(conversation)?.session ?? null
        if (session === null) continue
        try {
          this.host.publishStateIfChanged(session)
        } catch (error) {
          console.warn(
            `runtime host could not publish the providers' limits: ${errorMessage(error)}`,
          )
        }
      }
    })
  }

  limitsForAPerson(): LedgerWalk<ProviderLimitSeen> {
    const now = this.host.now()
    const epoch = this.host.providerLimitEpoch
    let walk: LedgerWalk<ProviderLimitSeen>
    try {
      walk = this.deps.store.providerLimitsSeen(
        now,
        this.host.signInChangedAt(),
        this.host.limitAccountSnapshot(),
      )
    } catch (error) {
      this.invalidateProviderLimitFacts()
      throw error
    }
    this.host.prepareProviderLimitFacts(walk, now, epoch)
    return limitsForDisplay(limitsOfTheAccountInUse(walk, this.host.usageInUse(), now))
  }

  /** The legacy window contract also reads through the canonical limits worker. */
  async readLimitsForWindow(): Promise<LedgerWalk<ProviderLimitSeen>> {
    if (this.deps.limitsReader === undefined) return this.limitsForAPerson()
    const result = await this.readWorkerLimits()
    if (this.host.launches().closed) throw new WindowReadUnavailable()
    return limitsForDisplay(result.display)
  }

  private async readWorkerLimits(): Promise<LimitsReadResult> {
    const reader = this.deps.limitsReader
    if (reader === undefined || this.host.launches().closed) throw new WindowReadUnavailable()
    return reader.read({
      capturedAt: this.host.now(),
      signInChangedAt: Object.fromEntries(this.host.signInChangedAt()),
      accountLives: this.host.limitAccountSnapshot(),
      usage: this.host.usageInUse(),
    })
  }

  /** Reads dated display evidence; only validated canonical snapshots prepare conversation facts. */
  async readLimitsDisplay(): Promise<LimitsDisplayAnswer> {
    const reader = this.deps.limitsReader
    const unavailable = (): LimitsDisplayAnswer => ({
      is: 'unavailable',
      ...(reader?.scope ?? { databaseEpoch: 0, signInEpoch: 0 }),
    })
    if (reader === undefined || this.host.launches().closed) return unavailable()
    try {
      const result = await this.readWorkerLimits()
      if (this.host.launches().closed) return unavailable()
      return {
        is: 'read',
        reading: {
          operation: result.operation,
          databaseEpoch: result.databaseEpoch,
          signInEpoch: result.signInEpoch,
          pinStartedAt: result.snapshotPinStartedAt,
          pinFinishedAt: result.snapshotPinnedAt,
          evaluatedAt: result.evaluatedAt,
          usageAt: result.inputCapturedAt,
          finishedAt: result.readFinishedAt,
          walked: limitsForDisplay(result.display),
        },
      }
    } catch {
      return unavailable()
    }
  }

  instructionAsksForAPerson(): readonly InstructionAskWaiting[] {
    return this.host.forAPerson('instructionAsksForAPerson', () =>
      this.instructionAsksForAPersonComposed(),
    )
  }

  private instructionAsksForAPersonComposed(): readonly InstructionAskWaiting[] {
    return this.host.instructionAsksNow()
  }
}
