import { errorMessage } from '@brobot2/runtime/wire-values'
import type { PerAnswerReads } from './per-answer-reads'
import { oncePerAnswer, type SessionStore } from '../../db/session-store'
import type { LaunchRegistry } from '../launch-registry'
import { THE_ONE_CLOCK_ERA, type PlannedWake } from './schedule-planning'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { FactsAQueueCarries, TurnFacts } from '../message-records'
import { agentCallerId, type RuntimeEventSink, type Caller } from '../conversation-caller'
import type { Exchange } from '../../../shared/last-exchange'
import { type WorkThatNamesIt } from '../../../shared/piece-called'
import { type QueueOutcome } from '../../../shared/runtime-ipc'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { MailboxKind } from '../../../shared/conversation-events'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import type { RowsUnread } from '../../../shared/rows-unread'
import { type TurnOrigin } from '../turn-origin'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { composeWhatEachPieceIsWaitingOn } from '../../../shared/task-wait-vocabulary'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type { PieceRow, WhatAConversationIsWaitingOn } from '../../../shared/task-contracts'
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
import {
  isScheduleEvidence,
  ScheduleEvidence,
  type ScheduleEvidenceRow,
} from '../schedule-evidence'
import { type WordsForTheNextStart, type HostedSession } from './hosted-session'
import { SCHEDULES_HELD, type WakeUp } from './wakes-and-restarts'
import {
  NOT_REMOVED_UNREADABLE,
  NOT_REMOVED_OPEN_TWICE,
  NOT_REMOVED_NOT_SAVED,
} from './services-and-records'
import { type SessionSlot } from './session-slot'
import { PREVIEW_CHARS } from '../../../shared/text-budgets'
import type { DeliveryAndWindow } from './delivery-and-window'
import type { SendNotices } from './send-notices'
import type { LedgerWrites } from './ledger-writes'

type ServiceStartsDeps = Pick<RuntimeHostDeps, 'profileExecution' | 'store' | 'windowReader'>

/** What ServiceStarts reaches in RuntimeHost, each read only when called. */
interface ServiceStartsHost {
  startsATurn(
    sessionId: string,
    held: readonly QueuedMessage[] | ReturnType<SessionStore['messagesWaitingIn']>,
  ): boolean
  queuedAhead(piece: string, owner: string): number | null
  whenItsActivePieceStalled(service: string): number | null
  aCutToContinue(conversation: string): boolean
  aServiceMayTakeItsNext(conversation: string): void
  endTheServicesBriefUnsent(conversation: string, messageId: string, why: string): boolean
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  holdUntilItStarts: LedgerWrites['holdUntilItStarts']
  itStoppedUnder(session: HostedSession): boolean
  keepTheProfileEntry(identity: string, entry: ProfileExecution | null, must: boolean): void
  keptStopped(sessionId: string): boolean
  nameByItsWork(conversation: string): string
  noteTheSending: SendNotices['noteTheSending']
  oneWaitReadPerAnswer: PerAnswerReads['oneWaitReadPerAnswer']
  originOf(by: Caller): TurnOrigin | null
  ownsTheExchangeShownWith(piece: PieceRow): boolean
  refuseBeforeAStart: DeliveryAndWindow['refuseBeforeAStart']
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

  stillOnThePieceItWasCutOn(conversation: string): boolean {
    const piece = this.host.piecesTheCutsWereOn().get(conversation)
    return piece === undefined || this.host.thePieceItIsOn(conversation)?.piece === piece
  }

  workThatNames(
    conversation: string,
    unread?: RowsUnread,
    prepared?: () => WorkThatNamesIt | null,
  ): WorkThatNamesIt | null {
    if (this.itIsAService(conversation)) return null
    return prepared === undefined ? this.deps.store.workThatNames(conversation, unread) : prepared()
  }

  /**
   * Start an idle service for held messages on its active piece. A service with no active piece
   * takes its next one from the work queue.
   */
  startForWhatWaits(service: string): void {
    if (this.host.startupRepairs().has(service)) {
      void this.host.settleBeforeUse(service).then(
        () => this.startForWhatWaits(service),
        (error: unknown) => {
          console.warn(`runtime host could not repair ${service}: ${errorMessage(error)}`)
        },
      )
      return
    }
    if (this.deps.profileExecution?.owned !== true) return
    if (this.host.slots().has(service) || this.host.startsInFlight().has(service)) return
    if (this.host.launches().closed || this.host.keptStopped(service)) return
    if (this.host.startComingAfterTheRestart().has(service) || this.host.aCutToContinue(service))
      return
    if (this.host.wakeUps().has(service)) return
    try {
      const kind = this.host.theServiceOf(service)
      if (kind === null || kind === 'unknown') return
      if (this.host.theQueueOf(service)?.blocking.length !== 1) return
      if (!this.host.startsATurn(service, this.deps.store.messagesWaitingIn(service))) return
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
    const toProfile = from?.who === 'a-caller-with-an-id' ? this.host.profileOf()(to) : null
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
      facts.sentFileSuffix,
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

  theReachOfACallersWords(
    sessionId: string,
    queued: Pick<QueuedMessage, 'origin' | 'piece' | 'rebrief'>,
  ): 'reaches' | 'outlived' | 'unknown' | null {
    const from = queued.origin
    if (from?.who !== 'a-caller-with-an-id') return null
    try {
      const kind = this.host.theServiceOf(sessionId)
      if (kind === null) return null
      if (kind === 'unknown' && !this.host.profileExecution().readable) return 'unknown'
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
      !this.host.startsInFlight().has(session.id) &&
      !this.host.stopsOnTheirWay().has(session) &&
      !this.host.itStoppedUnder(session) &&
      session.flushing === null &&
      session.handle.status() === 'idle' &&
      !this.host.startsATurn(session.id, session.mailbox) &&
      session.holdingQueue === 0 &&
      !this.host.arrivals().has(session.id) &&
      !this.host.somethingIsOnItsWayTo(session) &&
      !somethingRunning(session.background) &&
      !scheduleHeld(session.scheduled)
    )
  }

  startTheServiceFor(conversation: string, messageId: string): void {
    if (this.host.servicesStarting().has(conversation)) return
    this.host.servicesStarting().add(conversation)
    void this.host.ensureRunning(conversation, null).then(
      () => {
        this.host.servicesStarting().delete(conversation)
        this.host.aServiceMayTakeItsNext(conversation)
      },
      (error: unknown) => {
        console.warn(
          `runtime host could not start ${conversation} for its next piece: ${errorMessage(error)}`,
        )
        if (this.host.launches().closed || this.host.slots().get(conversation)?.session != null) {
          this.host.servicesStarting().delete(conversation)
          return
        }
        if (!this.host.endTheServicesBriefUnsent(conversation, messageId, errorMessage(error))) {
          this.host.servicesHeldBack().add(conversation)
        }
        this.host.servicesStarting().delete(conversation)
      },
    )
  }

  aServiceBrief(session: HostedSession, queued: QueuedMessage): boolean {
    if (queued.kind !== 'work' || queued.piece === undefined || queued.rebrief === true) {
      return false
    }
    if (this.host.theServiceOf(session.id) === null) return false
    return this.deps.store
      .piecesOwnedBy(session.id)
      .some((one) => one.piece === queued.piece && one.messageId === queued.id)
  }

  queuedAhead(piece: string, owner: string): number | null {
    if (this.host.theServiceOf(owner) === null) return null
    const open = this.deps.store
      .piecesOwnedBy(owner, rowsUnreadOnce())
      .filter((one) => TASK_IS_OPEN[one.state])
    const at = open.findIndex((one) => one.piece === piece)
    return at < 0 ? null : at
  }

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
    const read = this.host.profileExecution()
    const entry = read.readable ? read.kept.profiles[identity] : undefined
    if (entry?.serviceConversation !== conversation) {
      if (now === 'going') throw new Error('this is not the conversation kept as the service’s')
      return
    }
    if (
      now === 'going' &&
      (this.host.profileExecutionConflicts().includes(identity) || entry.reserved !== undefined)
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
    const read = this.host.profileExecution()
    if (!read.readable) throw new Error('worker ownership is unreadable')
    const selected = new Set(tree)
    const affected: { identity: string; giver: string }[] = []
    let left = 8192
    const lineage = oncePerAnswer((id) => {
      const ids = this.deps.store.workerLineage(id)
      left -= ids.length
      if (left < 0) throw new Error('worker ownership exceeds its reading bound')
      return ids
    })
    for (const [identity, entry] of Object.entries(read.kept.profiles)) {
      for (const pool of entry.workerPools ?? []) {
        const ids = [...lineage(pool.giver)]
        for (const worker of pool.workers) {
          const { phase: bindingPhase } = worker
          if (
            bindingPhase === 'reserved' &&
            this.deps.store.recordedOne(worker.conversation) === null
          ) {
            if (
              this.host.slots().has(worker.conversation) ||
              this.host.startsInFlight().has(worker.conversation)
            )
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
        if (this.host.profileExecutionConflicts().includes(identity) || pool.removing === true) {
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
    const read = this.host.profileExecution()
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
    this.host.setProfileExecution({ readable: true, kept })
  }

  retireTheEntryOf(identity: string): ProfileExecution | null {
    const read = this.host.profileExecution()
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

  settleTheRetiredEntryOf(identity: string, was: ProfileExecution): void {
    try {
      const stays = this.deps.store.agentIdentities().some((one) => one.id === identity)
      this.host.keepTheProfileEntry(identity, stays ? was : null, false)
    } catch (error) {
      console.warn(`runtime host could not settle ${identity}’s kept entry: ${errorMessage(error)}`)
    }
  }

  takeTheKeptAttempts(): void {
    try {
      this.host.scheduleAttemptBook().hydrate()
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

  async reserveItsStart(
    conversation: string,
    planned: PlannedWake,
    now: number,
    reserved?: ScheduleStartReservation,
  ): Promise<ScheduleStartReservation | null> {
    try {
      return await this.host
        .scheduleAttemptBook()
        .reserveStart(conversation, planned.admission, planned.runs, now, reserved)
    } catch (error) {
      throw new Error(
        `what this start is made for cannot be kept, so it is not made: ${errorMessage(error)}`,
        { cause: error },
      )
    }
  }

  async letGoOfItsReservation(
    conversation: string,
    reserved = this.host.startsReserved().get(conversation),
  ): Promise<void> {
    if (reserved === undefined) return
    if (this.host.startsReserved().get(conversation) === reserved)
      this.host.startsReserved().delete(conversation)
    try {
      await this.host.scheduleAttemptBook().releaseStart(conversation, reserved, this.host.now()())
    } catch (error) {
      console.warn(
        `runtime host could not put back the start it reserved for ${conversation}, so it stays ` +
          `kept as made: ${errorMessage(error)}`,
      )
    }
  }

  async forgetTheirAttempts(conversations: readonly string[]): Promise<void> {
    try {
      await this.host.scheduleAttemptBook().forgetConversations(conversations)
    } catch (error) {
      console.warn(
        `runtime host could not forget what it did about deleted conversations' jobs: ${errorMessage(error)}`,
      )
    }
  }

  /**
   * Whether a conversation has anything to lose to a reset of its provider: a schedule it holds, an
   * evidence this run built or a scheduling row in its ledger, whichever came first.
   */
  hasASchedule(session: HostedSession): boolean {
    return (
      scheduleHeld(session.scheduled) ||
      this.host.scheduleEvidence().has(session.id) ||
      this.deps.store.holdsSchedulingRows(session.id)
    )
  }

  /**
   * A conversation's scheduling evidence ({@link scheduleEvidence}): built from its ledger the first
   * time it is asked for, and kept in step from then on.
   */
  itsEvidence(conversation: string): ScheduleEvidence {
    const held = this.host.scheduleEvidence().get(conversation)
    if (held !== undefined) {
      // Most recently used last, so the cap drops the one unread longest.
      this.host.scheduleEvidence().delete(conversation)
      this.host.scheduleEvidence().set(conversation, held)
      return held
    }
    const ahead = this.readAhead.get(conversation)
    if (ahead !== undefined) {
      this.readAhead.delete(conversation)
      return this.hold(conversation, ahead.evidence, ahead.cut)
    }
    const read = this.deps.store.scheduleEvidenceRows(conversation)
    return this.hold(conversation, this.evidenceOf(conversation, read.rows), read.cut)
  }

  private evidenceOf(
    conversation: string,
    rows: ReturnType<SessionStore['scheduleEvidenceRows']>['rows'],
  ): ScheduleEvidence {
    const evidence = new ScheduleEvidence(conversation, () => THE_ONE_CLOCK_ERA)
    for (const row of rows) evidence.add(row)
    return evidence
  }

  private hold(conversation: string, evidence: ScheduleEvidence, cut: boolean): ScheduleEvidence {
    const unmarked = this.host.scheduleAttemptBook().resetUnmarkedAt(conversation)
    if (unmarked !== undefined) evidence.itsProviderWasResetAt(unmarked)
    if (cut) {
      evidence.itsHistoryIsCut()
      console.info(
        `runtime host: ${conversation} holds more scheduling history than is read — a job made ` +
          'before the rows read is known only from where it is still listed',
      )
    }
    this.host.scheduleEvidence().set(conversation, evidence)
    if (this.host.scheduleEvidence().size > SCHEDULES_HELD) {
      const oldest = this.host.scheduleEvidence().keys().next().value
      if (oldest !== undefined) this.host.scheduleEvidence().delete(oldest)
    }
    return evidence
  }

  /** Conversations whose rows the worker is reading, each with the rows kept since it began. */
  private readonly beingRead = new Map<string, ScheduleEvidenceRow[]>()
  /**
   * Evidence built from rows the worker read and nobody has asked for yet. It is not in
   * {@link scheduleEvidence}, whose entries the host treats as a conversation having used
   * scheduling this run, until {@link itsEvidence} is first asked for it.
   */
  private readonly readAhead = new Map<string, { evidence: ScheduleEvidence; cut: boolean }>()
  /** The reads go one at a time, so they never fill the few places the window's reads wait in. */
  private lastRead: Promise<unknown> = Promise.resolve()

  /**
   * Reads a conversation's scheduling rows in the window worker, so that the first time its
   * evidence is asked for it is built and main does not read it. What was kept for the conversation
   * while the worker read is added after the rows it read, as it would be to evidence already held,
   * so the evidence is what main's own read would give. A conversation with no scheduling call in
   * its ledger keeps nothing here: its evidence is read at its first use, as it always was.
   */
  readItsEvidenceOffMain(conversation: string): void {
    const reader = this.deps.windowReader
    if (
      reader === undefined ||
      this.host.scheduleEvidence().has(conversation) ||
      this.readAhead.has(conversation) ||
      this.beingRead.has(conversation)
    )
      return
    const kept: ScheduleEvidenceRow[] = []
    this.beingRead.set(conversation, kept)
    this.lastRead = this.lastRead
      .then(() => reader.read({ kind: 'schedule-evidence', sessionId: conversation }))
      .then(
        (answer) => {
          if (
            answer.kind !== 'schedule-evidence' ||
            this.host.scheduleEvidence().has(conversation) ||
            this.host.launches().closed ||
            !answer.rows.some((row) => row.rowType === 'scheduled_work')
          )
            return
          const evidence = this.evidenceOf(conversation, answer.rows)
          const read = new Set(answer.rows.map((row) => `${String(row.at)}:${String(row.ordinal)}`))
          for (const row of kept)
            if (!read.has(`${String(row.at)}:${String(row.ordinal)}`)) evidence.add(row)
          this.readAhead.set(conversation, { evidence, cut: answer.cut })
          if (this.readAhead.size > SCHEDULES_HELD) {
            const oldest = this.readAhead.keys().next().value
            if (oldest !== undefined) this.readAhead.delete(oldest)
          }
        },
        () => {},
      )
      .catch((error: unknown) => {
        console.warn(
          `runtime host could not read ${conversation}'s scheduling rows: ${errorMessage(error)}`,
        )
      })
      .finally(() => {
        if (this.beingRead.get(conversation) === kept) this.beingRead.delete(conversation)
      })
  }

  /** One more row of a conversation's ledger, added to the evidence kept for it, if any is. */
  aScheduleRowWasKept(
    conversation: string,
    ordinal: number,
    event: { readonly type: string },
    at: number,
  ): void {
    if (!isScheduleEvidence(event.type, event)) return
    const row = { ordinal, at, rowType: event.type, payload: event }
    const evidence =
      this.host.scheduleEvidence().get(conversation) ?? this.readAhead.get(conversation)?.evidence
    if (evidence !== undefined) evidence.add(row)
    else this.beingRead.get(conversation)?.push(row)
  }
}
