import type { LaunchRegistry } from '../launch-registry'
import type { ConversationProviderBlock, SessionLiveness } from '../../../shared/runtime-ipc'
import { type CurrentFact, CurrentProviderLimitFacts } from '../current-provider-limit-facts'
import type { HostedSession } from './hosted-session'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import type { LedgerWalk } from '../../../shared/question-contracts'
import type { LimitsDisplayAnswer } from '../../../shared/limits-display'
import type { LimitsReadInput, LimitsReadResult } from '../../database/limits-read-protocol'
import {
  type LimitsWriterStamp,
  completeCanonicalLimits,
  freshLimitsSnapshot,
} from '../../database/limits-checks'
import type { McpServerRequestForAPerson } from '../../../shared/conversation-events'
import type { Provider } from '@brobot2/shared'
import type { ProviderLimitAccountLife, ProviderLimitSeen } from '../../../shared/provider-limit'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { ProviderLimitDisclosure } from '../session-disclosures'
import { type ReadingInUse, limitsOfTheAccountInUse } from '../../usage-readings/limits-in-use'
import { type RowsUnread, rowsUnreadOnce } from '../../../shared/rows-unread'
import type { RuntimeHostDeps } from '../host-dependencies'
import { type SessionSlot, onItsWayOut } from './session-slot'
import { type SessionStore, ledgersSkippedOf } from '../../db/session-store'
import { aStallItsGiverCanBeToldOf, type StalledWork } from '../../../shared/stalled-work'
import type { StoppedWorkForAPerson } from '../../../shared/stopped-work'
import { WindowReadUnavailable } from '../../database/window-reads'
import type { WindowRoutingReads } from '../../db/window-routing-reads'
import { aPersonsOwn } from './whose-words'
import { aPersonsStopStands } from './reconciliation-notices'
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
  windowRoutingReads(): WindowRoutingReads
  now(): number
  providerLimitEpoch: number
  providerLimitExpiry: ReturnType<typeof setTimeout> | null
  forAPerson<T>(name: string, compose: () => T, complete?: (value: T) => boolean): T
  instructionAsksNow(): readonly InstructionAskWaiting[]
  isCurrentLife(session: HostedSession): boolean
  itsHolderIsStopped(holder: string, answer?: RowsUnread): boolean
  limitAccountOf(conversation: string, at: number): string | null
  limitAccountSnapshot(): ProviderLimitAccountLife[] | undefined
  mcpServerRequestsNow(): ReturnType<SessionStore['mcpServerRequestsWaiting']>
  moveTheListing(): void
  nameByItsWorkUnder(conversation: string, piece: string | null): string
  oneCallingPerAnswer(): (conversation: string) => string
  prepareProviderLimitFacts(
    walk: LedgerWalk<ProviderLimitSeen>,
    at: number,
    epoch: number,
    confirmedThrough?: number,
  ): void
  publishStateIfChanged(session: HostedSession): void
  shown<Row>(walk: LedgerWalk<Row>, conversationOf: (row: Row) => string): LedgerWalk<Row>
  stateMayHaveMoved(conversation: string): void
  theOneInItsPlace(sessionId: string): string
  usageInUse(): Record<Provider, ReadingInUse[]>
  whatToCallTheConversation(conversation: string): string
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

  invalidateProviderLimitFacts(): void {
    this.host.providerLimitEpoch++
    this.host.providerLimitFacts().invalidate()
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
    const fact: CurrentFact<ConversationProviderBlock> =
      provider === undefined
        ? { status: 'current', value: null }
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

  providerLimitDisclosures(
    session: HostedSession,
    queued = queuedDisclosure(session.mailbox),
  ): ProviderLimitDisclosure {
    const now = this.host.now()
    const origins = new Map(session.mailbox.map((message) => [message.id, aPersonsOwn(message)]))
    const current =
      this.host.isCurrentLife(session) && !onItsWayOut(this.host.slots().get(session.id)!)
    return {
      ...(current
        ? this.providerBlockDisclosure(session.id, session.provider)
        : {
            providerBlockStatus: 'current' as const,
            providerBlock: null,
            providerBlockLastKnown: null,
          }),
      queued: queued.map((row) => {
        const person = origins.get(row.id)
        const fact =
          !current || person === undefined
            ? ({ status: 'unavailable' } as const)
            : this.host
                .providerLimitFacts()
                .hold(session.provider, person, now, this.host.limitAccountOf(session.id, now))
        return fact.status === 'unavailable'
          ? { ...row, holdReasonStatus: 'unavailable' as const }
          : { ...row, holdReasonStatus: 'current' as const, holdReason: fact.value }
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

  /**
   * Every agent's request to register an MCP server that waits on a person, oldest first, each
   * with what its asking conversation is called. A read, on no toolset.
   */
  mcpServerRequestsForAPerson(): readonly McpServerRequestForAPerson[] {
    return this.host.forAPerson('mcpServerRequestsForAPerson', () =>
      this.mcpServerRequestsForAPersonComposed(),
    )
  }

  private mcpServerRequestsForAPersonComposed(): readonly McpServerRequestForAPerson[] {
    return this.host.mcpServerRequestsNow().map((one) => ({
      ...one,
      askerCalled: this.host.whatToCallTheConversation(
        this.host.theOneInItsPlace(one.conversation),
      ),
    }))
  }

  stalledWorkForAPerson(): LedgerWalk<StalledWork> {
    return this.host.forAPerson('stalledWorkForAPerson', () => this.stalledWorkForAPersonComposed())
  }

  stalledWorkForAPersonComposed(): LedgerWalk<StalledWork> {
    const whatToCall = this.host.oneCallingPerAnswer()
    const byItsWork = new Map<string, string>()
    const nameByItsWork = (conversation: string, piece: string): string => {
      const key = `${conversation}\u0000${piece}`
      const held = byItsWork.get(key)
      if (held !== undefined) return held
      const word = this.host.nameByItsWorkUnder(conversation, piece)
      byItsWork.set(key, word)
      return word
    }
    const unread = rowsUnreadOnce()
    const walked = this.host.shown(
      this.host.windowRoutingReads().queue('stalls', unread) ??
        this.deps.store.stalledWorkNobodyWasToldAbout(unread),
      (row) => row.owner,
    )
    return {
      walk: walked.walk,
      ledgers: walked.ledgers,
      rowsUnread: walked.rowsUnread,
      rows: walked.rows.flatMap((piece) => {
        if (!aStallItsGiverCanBeToldOf(piece)) return []
        // Quiet turns become visible only when their reminder ladder reaches the person.
        if (piece.stalledBecause === 'turn_ended') return []
        // What a restart left is the agents' to settle: the giver is told when it next runs.
        if (piece.stalledBecause === 'app_restarted') return []
        return [
          {
            piece: piece.piece,
            label: piece.label,
            title: piece.title,
            owner: piece.owner,
            ownerName: whatToCall(piece.owner),
            giver: piece.giver,
            giverName: whatToCall(piece.giver),
            because: piece.stalledBecause,
            askedToStop:
              piece.stalledBy === null
                ? null
                : {
                    by: piece.stalledBy.by,
                    asker: piece.stalledBy.asker,
                    askerName:
                      piece.stalledBy.asker === null
                        ? null
                        : nameByItsWork(piece.stalledBy.asker, piece.piece),
                  },
            stalledAt: piece.stalledAt,
          },
        ]
      }),
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  stoppedWorkForAPerson(): LedgerWalk<StoppedWorkForAPerson> {
    return this.host.forAPerson('stoppedWorkForAPerson', () => this.stoppedWorkForAPersonComposed())
  }

  stoppedWorkForAPersonComposed(): LedgerWalk<StoppedWorkForAPerson> {
    const nameOf = this.host.oneCallingPerAnswer()
    const unread = rowsUnreadOnce()
    const found = this.host.shown(
      this.host.windowRoutingReads().queue('stops', unread) ??
        this.deps.store.stalledWorkItsGiverWasToldAbout(unread),
      (row) => row.owner,
    )
    const rows = found.rows.flatMap((row) => {
      if (!aStallItsGiverCanBeToldOf(row) || row.stalledAt === null) return []
      if (!aPersonsStopStands(this.deps.store, row.owner, unread)) return []
      if (!this.host.itsHolderIsStopped(row.owner, unread)) return []
      const { piece, label, title, owner, giver, stalledAt } = row
      const holderName = nameOf(owner)
      const giverName = nameOf(giver)
      return [{ piece, label, title, holder: owner, holderName, giver, giverName, at: stalledAt }]
    })
    return {
      walk: found.walk,
      ledgers: found.ledgers,
      rowsUnread: unread.count,
      rows,
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }
}
