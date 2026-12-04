import { errorMessage } from '@brobot2/runtime/wire-values'
import type { LaunchRegistry } from '../launch-registry'
import { THE_ONE_CLOCK_ERA, type PlannedWake } from './schedule-planning'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { FactsAQueueCarries, ThePieceWrittenDown, TurnFacts } from '../message-records'
import type { StateLedger, WorkOutOf } from '../work-records'
import { agentCallerId, type RuntimeEventSink, type Caller } from '../conversation-caller'
import { type Provider } from '@brobot2/shared'
import type { Exchange } from '../../../shared/last-exchange'
import { type WorkThatNamesIt } from '../../../shared/piece-called'
import { type QueueOutcome } from '../../../shared/runtime-ipc'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { MailboxKind } from '../../../shared/conversation-events'
import type { StateWork } from '../../../shared/task-contracts'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import type { RowsUnread } from '../../../shared/rows-unread'
import { type TurnOrigin } from '../turn-origin'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { composeWhatEachPieceIsWaitingOn } from '../../../shared/task-wait-vocabulary'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type { PieceRow, WhatAConversationIsWaitingOn } from '../../../shared/task-contracts'
import type { AgentModelChoice, ModelAndEffort } from '../../../shared/model-choice-contracts'
import type { QueuedMessage } from '../queued-message'
import { scheduleHeld, somethingRunning } from '../../../shared/agent-state'
import {
  createScheduleAttemptsOwner,
  type ScheduleStartReservation,
} from '../schedule-attempts-owner'
import {
  entryWithout,
  type ProfileExecution,
  type ProfileExecutionRead,
} from '../../profile-execution-file'
import { ScheduleEvidence } from '../schedule-evidence'
import {
  isRunnableHeldMessage,
  somethingRunnableIsHeld,
  type WhereHeldWordsWait,
} from './deliveries'
import { type WordsForTheNextStart, type HostedSession } from './hosted-session'
import { SCHEDULES_HELD, type WakeUp } from './wakes-and-restarts'
import {
  NOT_REMOVED_UNREADABLE,
  NOT_REMOVED_OPEN_TWICE,
  NOT_REMOVED_NOT_SAVED,
} from './services-and-records'
import { type SessionSlot } from './session-slot'
import { PREVIEW_CHARS } from '../../../shared/text-budgets'
import { ServiceConversations } from './service-conversations'

type ServiceStartsDeps = Pick<RuntimeHostDeps, 'profileExecution' | 'store'>

/** What ServiceStarts reaches in RuntimeHost, each read only when called. */
interface ServiceStartsHost {
  queuedAhead(piece: string, owner: string): number | null
  whenItsActivePieceStalled(service: string): number | null
  aCutToContinue(conversation: string): boolean
  aServiceMayTakeItsNext(conversation: string): void
  endTheServicesBriefUnsent(conversation: string, messageId: string, why: string): boolean
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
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
  itStoppedUnder(session: HostedSession): boolean
  keepTheProfileEntry(identity: string, entry: ProfileExecution | null, must: boolean): void
  keptStopped(sessionId: string): boolean
  nameByItsWork(conversation: string): string
  noteTheSending(
    origin: TurnOrigin | null,
    target: Pick<HostedSession, 'id'>,
    kind: AgentMessageKind,
    about: { readonly piece: string; readonly label: string } | null,
    messageId: string | null,
    toProfile: string | null,
    words: string,
    receiver: {
      readonly messageAct?: string
      readonly addressedAs?: string
      readonly toLabel?: string
    },
  ): ((delivery: 'sent' | 'queued') => void) | undefined
  oneWaitReadPerAnswer(
    unread?: RowsUnread,
    ledger?: (id: string) => StateLedger,
    workOut?: WorkOutOf<StateWork>,
  ): (id: string) => WhatAConversationIsWaitingOn
  originOf(by: Caller): TurnOrigin | null
  ownsTheExchangeShownWith(piece: PieceRow): boolean
  refuseBeforeAStart(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    messageAct?: string,
  ): Promise<void>
  settleBeforeUse(owner: string): Promise<void>
  somethingIsOnItsWayTo(session: HostedSession): boolean
  theOneInItsPlace(sessionId: string): string
  thePieceItIsOn(service: string): PieceRow | null
  thePieceItIsOnFor(service: string, by: Caller): PieceRow | null
  theQueueOf(
    conversation: string,
  ): { readonly blocking: readonly PieceRow[]; readonly waiting: readonly PieceRow[] } | null
  theReachOfHeldWords(
    sessionId: string,
    queued: QueuedMessage,
  ): 'reaches' | 'outlived' | 'unknown' | null
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  arrivals(): Map<string, Promise<void>>
  launches(): LaunchRegistry
  now(): () => number
  piecesTheCutsWereOn(): Map<string, string>
  profileExecution(): ProfileExecutionRead
  setProfileExecution(value: ProfileExecutionRead): void
  profileExecutionConflicts(): readonly string[]
  profileOf(): (conversation: string) => string | null
  scheduleAttemptBook(): ReturnType<typeof createScheduleAttemptsOwner>
  scheduleEvidence(): Map<string, ScheduleEvidence>
  serviceConversations(): ServiceConversations
  servicesHeldBack(): Set<string>
  servicesStarting(): Set<string>
  slots(): Map<string, SessionSlot>
  startComingAfterTheRestart(): Set<string>
  startsInFlight(): Map<string, Promise<string>>
  startsReserved(): Map<string, ScheduleStartReservation>
  startupRepairs(): Set<string>
  stopsOnTheirWay(): Map<HostedSession, number>
  wakeUps(): Map<string, WakeUp>
}

/**
 * What the conversations the app starts for its services hold and do: queuing a caller's words,
 * starting the service for a piece, reserving a start and letting it go, and keeping its attempts.
 */
export class ServiceStarts {
  constructor(
    private readonly readDeps: () => ServiceStartsDeps,
    private readonly host: ServiceStartsHost,
  ) {}

  private get deps(): ServiceStartsDeps {
    return this.readDeps()
  }

  private get arrivals(): Map<string, Promise<void>> {
    return this.host.arrivals()
  }

  private get launches(): LaunchRegistry {
    return this.host.launches()
  }

  private get now(): () => number {
    return this.host.now()
  }

  private get piecesTheCutsWereOn(): Map<string, string> {
    return this.host.piecesTheCutsWereOn()
  }

  private get profileExecution(): ProfileExecutionRead {
    return this.host.profileExecution()
  }

  private set profileExecution(value: ProfileExecutionRead) {
    this.host.setProfileExecution(value)
  }

  private get profileExecutionConflicts(): readonly string[] {
    return this.host.profileExecutionConflicts()
  }

  private get profileOf(): (conversation: string) => string | null {
    return this.host.profileOf()
  }

  private get scheduleAttemptBook(): ReturnType<typeof createScheduleAttemptsOwner> {
    return this.host.scheduleAttemptBook()
  }

  private get scheduleEvidence(): Map<string, ScheduleEvidence> {
    return this.host.scheduleEvidence()
  }

  private get serviceConversations(): ServiceConversations {
    return this.host.serviceConversations()
  }

  private get servicesHeldBack(): Set<string> {
    return this.host.servicesHeldBack()
  }

  private get servicesStarting(): Set<string> {
    return this.host.servicesStarting()
  }

  private get slots(): Map<string, SessionSlot> {
    return this.host.slots()
  }

  private get startComingAfterTheRestart(): Set<string> {
    return this.host.startComingAfterTheRestart()
  }

  private get startsInFlight(): Map<string, Promise<string>> {
    return this.host.startsInFlight()
  }

  private get startsReserved(): Map<string, ScheduleStartReservation> {
    return this.host.startsReserved()
  }

  private get startupRepairs(): Set<string> {
    return this.host.startupRepairs()
  }

  private get stopsOnTheirWay(): Map<HostedSession, number> {
    return this.host.stopsOnTheirWay()
  }

  private get wakeUps(): Map<string, WakeUp> {
    return this.host.wakeUps()
  }

  theServiceAgent(
    profile: string,
  ):
    | { readonly is: 'normal' | 'unknown'; readonly why?: string }
    | { readonly is: 'service'; readonly identity: string; readonly conversation: string | null } {
    return this.serviceConversations.theServiceAgent(profile)
  }

  recordTheServiceConversation(
    profile: string,
    provider: Provider,
    asked: AgentModelChoice | null = null,
    withStandingRoot = true,
  ): string {
    return this.serviceConversations.recordTheServiceConversation(
      profile,
      provider,
      asked,
      withStandingRoot,
    )
  }

  acceptAtTheService(
    service: string,
    giving: ThePieceWrittenDown,
    messageId: string,
    pairAsked: ModelAndEffort | null,
  ): void {
    return this.serviceConversations.acceptAtTheService(service, giving, messageId, pairAsked)
  }

  /**
   * Whether `conversation`, a service whose cut turn this launch goes on with, is still on the piece
   * that turn was on; `true` for any other conversation.
   */
  stillOnThePieceItWasCutOn(conversation: string): boolean {
    const piece = this.piecesTheCutsWereOn.get(conversation)
    return piece === undefined || this.host.thePieceItIsOn(conversation)?.piece === piece
  }

  /**
   * The work that names `conversation`, or none. ⛔ None for a service's, or one that may be: it holds
   * its callers' pieces, so it goes by its agent's name, and no caller reads another's piece in it.
   */
  workThatNames(conversation: string, unread?: RowsUnread): WorkThatNamesIt | null {
    if (this.host.theServiceOf(conversation) !== null) return null
    return this.deps.store.workThatNames(conversation, unread)
  }

  /**
   * Start an idle service for held messages on its active piece. A service with no active piece
   * takes its next one from the work queue.
   */
  startForWhatWaits(service: string): void {
    if (this.startupRepairs.has(service)) {
      void this.host.settleBeforeUse(service).then(
        () => this.startForWhatWaits(service),
        (error: unknown) => {
          console.warn(`runtime host could not repair ${service}: ${errorMessage(error)}`)
        },
      )
      return
    }
    if (this.deps.profileExecution?.owned !== true) return
    if (this.slots.has(service) || this.startsInFlight.has(service)) return
    if (this.launches.closed || this.host.keptStopped(service)) return
    // ⚑ A start already coming takes what waits with it: the restart's, a cut turn's, or a wake-up's.
    if (this.startComingAfterTheRestart.has(service) || this.host.aCutToContinue(service)) return
    if (this.wakeUps.has(service)) return
    try {
      const kind = this.host.theServiceOf(service)
      if (kind === null || kind === 'unknown') return
      if (this.host.theQueueOf(service)?.blocking.length !== 1) return
      if (!this.deps.store.messagesWaitingIn(service).some(isRunnableHeldMessage)) return
    } catch (error) {
      console.warn(`runtime host could not read what waits for ${service}: ${errorMessage(error)}`)
      return
    }
    this.host.ensureRunning(service, null).catch((error: unknown) => {
      console.warn(`runtime host did not start ${service} for what waits: ${errorMessage(error)}`)
    })
  }

  /** Keep the recipient's message and prepare the sender's single receipt. */
  async keepMessageForTheNextStart(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
    says: AgentMessageKind,
    onRecipient?: (recipient: string) => void,
  ) {
    const to = this.host.theOneInItsPlace(sessionId)
    onRecipient?.(to)
    await this.host.refuseBeforeAStart(to, text, by, attachments, facts.messageAct)
    const from = this.host.originOf(by)
    const toProfile = from?.who === 'a-caller-with-an-id' ? this.profileOf(to) : null
    const kept = await this.keptUntilItStarts(to, text, facts, kind, { by, says, attachments })
    const noteSending = this.host.noteTheSending(
      from,
      { id: to },
      says,
      facts.aboutPiece ?? null,
      kept.messageId,
      toProfile,
      text,
      this.theReceiverOf(to, facts),
    )
    return { to, kept, noteSending }
  }

  /**
   * What a sender's receipt says of the conversation its words went to: the act they pair with, the
   * name the sender used, and the name it goes by, when that is short enough.
   */
  theReceiverOf(
    to: string,
    facts: Pick<TurnFacts, 'messageAct' | 'addressedAs'>,
  ): { readonly messageAct?: string; readonly addressedAs?: string; readonly toLabel?: string } {
    let toLabel: string | undefined
    try {
      const named = this.host.nameByItsWork(to)
      if (named.length > 0 && named.length <= PREVIEW_CHARS) toLabel = named
    } catch {
      // Delivery does not depend on the optional display name.
    }
    const { messageAct, addressedAs } = facts
    return {
      ...(messageAct === undefined ? {} : { messageAct }),
      ...(addressedAs === undefined || addressedAs.length === 0 || addressedAs.length > 200
        ? {}
        : { addressedAs }),
      ...(toLabel === undefined ? {} : { toLabel }),
    }
  }

  /** Words held for `to`'s next start, answered `queued` once they are kept. */
  keptUntilItStarts(
    to: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: MailboxKind,
    left?: WordsForTheNextStart,
  ): Promise<Extract<QueueOutcome, { outcome: 'queued' }>> {
    return new Promise<Extract<QueueOutcome, { outcome: 'queued' }>>((kept, failed) => {
      this.host.holdUntilItStarts(
        to,
        text,
        facts,
        kind,
        (where, id) => {
          if (where === 'nowhere' || id === undefined) {
            failed(new Error('the words could not be kept for its next start'))
          } else kept({ outcome: 'queued', messageId: id })
        },
        undefined,
        left,
      )
    })
  }

  /**
   * Whether `conversation` belongs to a service.
   */
  itIsAService(conversation: string): boolean {
    return this.host.theServiceOf(conversation) !== null
  }

  /**
   * Whether `queued`, an agent's words held for `sessionId`, still reach it: `null` for words that
   * are not an agent's held for a service. `outlived` once the piece its sender gave is not the one
   * the service is on, and `unknown` where the service's queue, or the services list naming it,
   * can't be read: such words neither go nor end, and ask no stop. ⚑ A brief reaches it while the
   * piece it gives waits there: no piece holds the service in the tick its brief goes. ⛔ It never
   * throws: a read that fails is `unknown`.
   */
  theReachOfACallersWords(
    sessionId: string,
    queued: Pick<QueuedMessage, 'origin' | 'piece' | 'rebrief'>,
  ): 'reaches' | 'outlived' | 'unknown' | null {
    const from = queued.origin
    if (from?.who !== 'a-caller-with-an-id') return null
    try {
      const kind = this.host.theServiceOf(sessionId)
      if (kind === null) return null
      if (kind === 'unknown' && !this.profileExecution.readable) return 'unknown'
      const queue = this.host.theQueueOf(sessionId)
      if (queue === null) return 'unknown'
      const { piece } = queued
      if (piece !== undefined && queued.rebrief !== true) {
        if (queue.waiting.some((one) => one.piece === piece)) return 'reaches'
      }
      const by = { ownerId: agentCallerId(from.caller) }
      return this.host.thePieceItIsOnFor(sessionId, by) === null ? 'outlived' : 'reaches'
    } catch (error) {
      console.warn(`runtime host could not read whom ${sessionId} is on: ${errorMessage(error)}`)
      return 'unknown'
    }
  }

  /**
   * Whether a caller's words held for `session`, a service whose queue can't be read, wait for it:
   * only a person's own words go meanwhile.
   */
  aCallersWordsWaitForItsQueue(session: HostedSession): boolean {
    return session.mailbox.some(
      (queued) => this.host.theReachOfHeldWords(session.id, queued) === 'unknown',
    )
  }

  /**
   * Whether a running service is free for its next piece: nothing runs, waits or arrives in it, and
   * no stop is on its way to it.
   */
  freeForItsNextPiece(session: HostedSession): boolean {
    return (
      !this.startsInFlight.has(session.id) &&
      !this.stopsOnTheirWay.has(session) &&
      !this.host.itStoppedUnder(session) &&
      session.flushing === null &&
      session.handle.status() === 'idle' &&
      !somethingRunnableIsHeld(session) &&
      session.holdingQueue === 0 &&
      !this.arrivals.has(session.id) &&
      !this.host.somethingIsOnItsWayTo(session) &&
      !somethingRunning(session.background) &&
      !scheduleHeld(session.scheduled)
    )
  }

  /**
   * Start a service that runs nothing, for the brief `messageId` held for it. ⛔ A start that fails
   * ends that brief unsent, so its piece stalls and its giver is told; nothing starts it again.
   */
  startTheServiceFor(conversation: string, messageId: string): void {
    if (this.servicesStarting.has(conversation)) return
    this.servicesStarting.add(conversation)
    void this.host.ensureRunning(conversation, null).then(
      () => {
        this.servicesStarting.delete(conversation)
        this.host.aServiceMayTakeItsNext(conversation)
      },
      (error: unknown) => {
        console.warn(
          `runtime host could not start ${conversation} for its next piece: ${errorMessage(error)}`,
        )
        // ⚑ Cut by this app's quit, the brief stays held for its next start.
        if (this.launches.closed || this.slots.get(conversation)?.session != null) {
          this.servicesStarting.delete(conversation)
          return
        }
        // ⛔ An unsent brief that could not be ended keeps its service from starting again.
        if (!this.host.endTheServicesBriefUnsent(conversation, messageId, errorMessage(error))) {
          this.servicesHeldBack.add(conversation)
        }
        this.servicesStarting.delete(conversation)
      },
    )
  }

  /**
   * Whether `queued` is a service's brief, going on its own as the one piece it is handed: held
   * under the id its give was recorded with, which only this app sets.
   */
  aServiceBrief(session: HostedSession, queued: QueuedMessage): boolean {
    if (queued.kind !== 'work' || queued.piece === undefined || queued.rebrief === true) {
      return false
    }
    if (this.host.theServiceOf(session.id) === null) return false
    return this.deps.store
      .piecesOwnedBy(session.id)
      .some((one) => one.piece === queued.piece && one.messageId === queued.id)
  }

  /**
   * How many open pieces are ahead of `piece` at the service holding it, in the order they were
   * given; `null` for a piece no service holds, or one no longer open.
   */
  queuedAhead(piece: string, owner: string): number | null {
    if (this.host.theServiceOf(owner) === null) return null
    const open = this.deps.store
      .piecesOwnedBy(owner, rowsUnreadOnce())
      .filter((one) => TASK_IS_OPEN[one.state])
    const at = open.findIndex((one) => one.piece === piece)
    return at < 0 ? null : at
  }

  /**
   * `row`, with how many pieces are ahead of it when it is queued at a service. ⛔ A queued piece
   * reads as it waits in its service's queue: what that service waits on is its active piece's.
   */
  withItsPlaceInTheQueue(
    row: PieceRow,
    bounded?: {
      readonly pieces: readonly PieceRow[]
      readonly waits: (id: string) => WhatAConversationIsWaitingOn
    },
  ): PieceRow {
    if (row.messageId === null || row.briefHandedOver === true || !TASK_IS_OPEN[row.state]) {
      return row
    }
    if (this.host.theServiceOf(row.owner) === null) return row
    const open = bounded?.pieces.filter((one) => TASK_IS_OPEN[one.state])
    const queued =
      bounded === undefined
        ? this.host.theQueueOf(row.owner)?.waiting.find((one) => one.piece === row.piece)
        : open?.find((one) => one.state === 'waiting' && one.piece === row.piece)
    if (queued === undefined) return row
    const active =
      bounded === undefined
        ? []
        : composeWhatEachPieceIsWaitingOn(
            (open ?? []).filter((one) => one.state !== 'waiting'),
            bounded.waits,
          )
    const stalledAt =
      bounded === undefined
        ? this.host.whenItsActivePieceStalled(row.owner)
        : active.length === 1 && active[0]?.state === 'stalled'
          ? active[0].stalledAt
          : null
    return {
      ...queued,
      queuedBehind:
        bounded === undefined
          ? (this.host.queuedAhead(row.piece, row.owner) ?? 0)
          : Math.max(0, open?.findIndex((one) => one.piece === row.piece) ?? 0),
      ...(stalledAt === null ? {} : { queueStalledAt: stalledAt }),
    }
  }

  /**
   * The last exchange said with `piece`: its holder's. ⛔ At a service, only for the piece it is on:
   * for any other, that exchange is another caller's, and nothing of this piece was received.
   */
  theExchangeShownWith(piece: PieceRow): Exchange {
    return this.host.ownsTheExchangeShownWith(piece)
      ? this.deps.store.lastExchange(piece.owner)
      : { received: null, answer: null }
  }

  /** When the piece being worked on at `service` stalled, while it stays stalled; else `null`. */
  whenItsActivePieceStalled(service: string): number | null {
    const unread = rowsUnreadOnce()
    const active = composeWhatEachPieceIsWaitingOn(
      this.deps.store
        .piecesOwnedBy(service, unread)
        .filter((one) => TASK_IS_OPEN[one.state] && one.state !== 'waiting'),
      this.host.oneWaitReadPerAnswer(unread),
    )
    if (unread.count > 0 || unread.ledgersSkipped > 0 || active.length !== 1) return null
    return active[0]?.state === 'stalled' ? active[0].stalledAt : null
  }

  /**
   * A person's delete of `conversation`, the service `identity`'s one: `going` before its records
   * are deleted (a write that fails throws), then `gone` once they are, or `kept` if they are not.
   */
  theServiceConversationIs(
    identity: string,
    conversation: string,
    now: 'going' | 'gone' | 'kept',
  ): void {
    const read = this.profileExecution
    const entry = read.readable ? read.kept.profiles[identity] : undefined
    if (entry?.serviceConversation !== conversation) {
      if (now === 'going') throw new Error('this is not the conversation kept as the service’s')
      return
    }
    // ⛔ A service whose entry is unsettled, or which is starting another, keeps this one.
    if (
      now === 'going' &&
      (this.profileExecutionConflicts.includes(identity) || entry.reserved !== undefined)
    ) {
      throw new Error('what is kept about this service is unsettled')
    }
    if (now === 'going') {
      this.host.keepTheProfileEntry(identity, { ...entry, removing: conversation }, true)
    } else if (now === 'gone') {
      const { identityCreatedAt } = entry
      this.host.keepTheProfileEntry(identity, { kind: 'service', identityCreatedAt }, false)
    } else {
      this.host.keepTheProfileEntry(identity, entryWithout(entry, 'removing'), false)
    }
  }

  /** Complete pool membership for a physical delete tree, before anything is stopped. */
  normalPoolsInTree(tree: readonly string[]): readonly { identity: string; giver: string }[] {
    const read = this.profileExecution
    if (!read.readable) throw new Error('worker ownership is unreadable')
    const selected = new Set(tree)
    const affected: { identity: string; giver: string }[] = []
    const lineages = new Map<string, readonly string[]>()
    let left = 8192
    const lineage = (id: string): readonly string[] => {
      const known = lineages.get(id)
      if (known !== undefined) return known
      const ids = this.deps.store.workerLineage(id)
      left -= ids.length
      if (left < 0) throw new Error('worker ownership exceeds its reading bound')
      lineages.set(id, ids)
      return ids
    }
    for (const [identity, entry] of Object.entries(read.kept.profiles)) {
      for (const pool of entry.workerPools ?? []) {
        const ids = [...lineage(pool.giver)]
        for (const worker of pool.workers) {
          const { phase: bindingPhase } = worker
          if (
            bindingPhase === 'reserved' &&
            this.deps.store.recordedOne(worker.conversation) === null
          ) {
            if (this.slots.has(worker.conversation) || this.startsInFlight.has(worker.conversation))
              throw new Error('a worker is still starting')
            continue
          }
          ids.push(...lineage(worker.conversation))
        }
        if (!ids.some((id) => selected.has(id))) continue
        if (ids.some((id) => !selected.has(id))) {
          throw new Error(
            'This conversation shares workers with another conversation. Archive it instead.',
          )
        }
        if (this.profileExecutionConflicts.includes(identity) || pool.removing === true) {
          throw new Error('worker ownership is unsettled')
        }
        affected.push({ identity, giver: pool.giver })
      }
    }
    return affected
  }

  /** All affected pools are journalled in one owned-file write before their records can go. */
  markNormalPoolsRemoving(pools: readonly { identity: string; giver: string }[]): void {
    if (pools.length === 0) return
    const read = this.profileExecution
    if (!read.readable || this.deps.profileExecution?.owned !== true)
      throw new Error('worker ownership cannot be written')
    const profiles = { ...read.kept.profiles }
    for (const { identity, giver } of pools) {
      const entry = profiles[identity]
      if (entry === undefined) throw new Error('worker ownership changed')
      const pool = entry.workerPools?.find((one) => one.giver === giver)
      if (pool === undefined || pool.removing === true) throw new Error('worker ownership changed')
      profiles[identity] = {
        ...entry,
        workerPools: entry.workerPools!.map((one) =>
          one.giver === giver ? { ...one, removing: true } : one,
        ),
      }
    }
    const kept = { ...read.kept, profiles }
    this.deps.profileExecution.write(kept)
    this.profileExecution = { readable: true, kept }
  }

  /**
   * Before an identity's row goes, its kept entry is marked retired, so the entry outlives no
   * identity, even one made again at the same moment. ⛔ Where what is kept can't be read or
   * changed, the identity stays. Answers the entry as it was, or `null` for none.
   */
  retireTheEntryOf(identity: string): ProfileExecution | null {
    const read = this.profileExecution
    if (!read.readable) {
      console.warn(
        `runtime host did not remove ${identity}, since the services list can’t be read (${read.why})`,
      )
      throw new Error(NOT_REMOVED_UNREADABLE)
    }
    const entry = read.kept.profiles[identity]
    if (entry === undefined) return null
    if (this.deps.profileExecution?.owned !== true) throw new Error(NOT_REMOVED_OPEN_TWICE)
    try {
      this.host.keepTheProfileEntry(identity, { ...entry, retired: true }, true)
    } catch (error) {
      console.warn(`runtime host did not remove ${identity}: ${errorMessage(error)}`)
      throw new Error(NOT_REMOVED_NOT_SAVED, { cause: error })
    }
    return entry
  }

  /**
   * After a removal: a retired entry goes with its identity, or is as it was if the identity stays.
   */
  settleTheRetiredEntryOf(identity: string, was: ProfileExecution): void {
    try {
      const stays = this.deps.store.agentIdentities().some((one) => one.id === identity)
      this.host.keepTheProfileEntry(identity, stays ? was : null, false)
    } catch (error) {
      console.warn(`runtime host could not settle ${identity}’s kept entry: ${errorMessage(error)}`)
    }
  }

  /** What was kept of the starts and notices already made, taken as the host starts. */
  takeTheKeptAttempts(): void {
    try {
      this.scheduleAttemptBook.hydrate()
    } catch (error) {
      console.warn(
        `runtime host could not read what it had done about scheduled jobs: ${errorMessage(error)}`,
      )
    }
  }

  async keepItsAttempts(conversation: string, saved: Promise<void>): Promise<void> {
    try {
      await saved
    } catch (error) {
      console.warn(
        `runtime host could not keep what it did about ${conversation}'s jobs: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * **A start this app is about to make by itself, kept as made before it is made** — the starts its
   * plan asks for now and the runs they are for, written to the file first: unkept, a restart could
   * make the same start again. ⛔ It throws when it cannot be kept, and nothing is changed: no
   * start is made then. ⚑ What was kept before is held until the start registers
   * ({@link startsReserved}), so a start that fails puts it back ({@link letGoOfItsReservation}).
   */
  async reserveItsStart(
    conversation: string,
    planned: PlannedWake,
    now: number,
    reserved?: ScheduleStartReservation,
  ): Promise<ScheduleStartReservation | null> {
    try {
      return await this.scheduleAttemptBook.reserveStart(
        conversation,
        planned.admission,
        planned.runs,
        now,
        reserved,
      )
    } catch (error) {
      throw new Error(
        `what this start is made for cannot be kept, so it is not made: ${errorMessage(error)}`,
        { cause: error },
      )
    }
  }

  /**
   * ⚑ **A start this app reserved was not made**: what was kept before it is put back, so the start
   * is asked for again. ⛔ Written first, and put back in memory only once written: if it cannot
   * be written, the start stays kept as made, in memory as on disk, and no second one is made for
   * it — the safe side; its jobs then wait for a start from elsewhere. ⛔ It never throws.
   */
  async letGoOfItsReservation(
    conversation: string,
    reserved = this.startsReserved.get(conversation),
  ): Promise<void> {
    if (reserved === undefined) return
    if (this.startsReserved.get(conversation) === reserved) this.startsReserved.delete(conversation)
    try {
      await this.scheduleAttemptBook.releaseStart(conversation, reserved, this.now())
    } catch (error) {
      console.warn(
        `runtime host could not put back the start it reserved for ${conversation}, so it stays ` +
          `kept as made: ${errorMessage(error)}`,
      )
    }
  }

  /** What was kept of the starts made for conversations that are gone goes with them. */
  async forgetTheirAttempts(conversations: readonly string[]): Promise<void> {
    try {
      await this.scheduleAttemptBook.forgetConversations(conversations)
    } catch (error) {
      console.warn(
        `runtime host could not forget what it did about deleted conversations' jobs: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * A conversation's scheduling evidence ({@link scheduleEvidence}): built from its ledger the first
   * time it is asked for, and kept in step from then on.
   */
  itsEvidence(conversation: string): ScheduleEvidence {
    const held = this.scheduleEvidence.get(conversation)
    if (held !== undefined) {
      // Most recently used last, so the cap drops the one unread longest.
      this.scheduleEvidence.delete(conversation)
      this.scheduleEvidence.set(conversation, held)
      return held
    }
    const evidence = new ScheduleEvidence(conversation, () => THE_ONE_CLOCK_ERA)
    const read = this.deps.store.scheduleEvidenceRows(conversation)
    for (const row of read.rows) evidence.add(row)
    const unmarked = this.scheduleAttemptBook.resetUnmarkedAt(conversation)
    if (unmarked !== undefined) evidence.itsProviderWasResetAt(unmarked)
    if (read.cut) {
      evidence.itsHistoryIsCut()
      console.info(
        `runtime host: ${conversation} holds more scheduling history than is read — a job made ` +
          'before the rows read is known only from where it is still listed',
      )
    }
    this.scheduleEvidence.set(conversation, evidence)
    if (this.scheduleEvidence.size > SCHEDULES_HELD) {
      const oldest = this.scheduleEvidence.keys().next().value
      if (oldest !== undefined) this.scheduleEvidence.delete(oldest)
    }
    return evidence
  }
}
