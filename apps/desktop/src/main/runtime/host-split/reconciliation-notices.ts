import type { ProviderFailureAt, WorkRow, SessionStore } from '../../db/session-store'
import type { WindowIncidentReads } from '../../database/index'
import type { StopsRead } from '../../../shared/how-work-stopped'
import type { UserTurnEvent } from '../../../shared/human-answer-contracts'
import type { WaitOn } from '../../../shared/task-events'
import { rowsUnreadOnce, type RowsUnread } from '../../../shared/rows-unread'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import type {
  WorkReconciliationEvent,
  ProviderFailureReconciliationEvent,
  ReconciliationReceipt,
  HolderReconciliationReceipt,
} from '../../../shared/reconciliation-contracts'
import { receiptAsKept } from '../../../shared/work-reconciliation'
import { errorMessage } from '@brobot2/runtime/wire-values'
import {
  type CircleStands,
  type ReconciliationPiece,
  aStepStillNeedsItsNotice,
  circleKeyOf,
  currentIncident,
} from '../work-reconciliation'
import type { WorkIncident } from '../../../shared/work-incidents'
import { theStallAndItsAsk, theAskNamed, AN_AGENT_THIS_APP_CANNOT_NAME } from '../reply-rails'
import { AT_ONCE_START_GAPS, RESTART_STOPPED_WITHIN_MS, type WakeUp } from './wakes-and-restarts'
import { NOTICE_MEANS } from '../../../shared/app-notice'
import type {
  RecordedProviderFailure,
  ProviderFailureRecipient,
  HostedSession,
} from './hosted-session'
import type { RoutedRequest } from '../../../shared/question-contracts'
import type { SessionSlot } from './session-slot'
import type { QueuedMessage } from '../queued-message'
import type { FactsAQueueCarries } from '../message-records'
import type { RuntimeEventSink } from '../conversation-caller'
import type { HowItWasTakenBack, IntoItsLedger, WhereHeldWordsWait } from './deliveries'

/** What ReconciliationNotices reaches in RuntimeHost, each read only when called. */
interface ReconciliationNoticesHost {
  slots(): ReadonlyMap<string, SessionSlot>
  windowIncidentReads(): Pick<WindowIncidentReads, 'waitTarget'>
  wakeUps(): ReadonlyMap<string, WakeUp>
  launches(): { readonly closed: boolean }
  startupRepairs(): ReadonlySet<string>
  startsInFlight(): ReadonlyMap<string, Promise<string>>
  heldAtAStop(): Map<string, QueuedMessage[]>
  restartWakes(): Promise<void>
  setRestartWakes(wake: Promise<void>): void
  lastPacedStart(): number
  setLastPacedStart(at: number): void
  startGapMs(): number
  workRunningElsewhere(): ReadonlySet<string>
  now(): number
  archivedAt(id: string): number | null
  theIdsItStandsFor(id: string): readonly string[]
  keptStopped(id: string): boolean
  writeIntoItsLedger(id: string, event: IntoItsLedger, landed?: () => void): void
  itIsAService(id: string): boolean
  holdUntilItStarts(
    id: string,
    text: string,
    facts: FactsAQueueCarries,
    kind: 'notice',
    kept: (where: WhereHeldWordsWait, id?: string) => void,
    messageId?: string,
  ): void
  runsNow(id: string): boolean
  ensureRunning(id: string, window: RuntimeEventSink | null): Promise<string>
  takeQueuedBack(session: HostedSession, queued: QueuedMessage, why: HowItWasTakenBack): void
  theOneInItsPlace(id: string): string
  reconciliationReading(piece: string): { rows: ReconciliationPiece[] }
  reconciliationMayWake(target: string): boolean
  reconciliationWords(piece: ReconciliationPiece, receipt: ReconciliationReceipt): string
  wakeReconciliationRecipient(target: string, stillGoes: () => boolean): Promise<boolean>
  reconciliationNoticeStillGoes(target: string, messageId: string, piece?: string): boolean
  aCircleStands(row: ReconciliationPiece, waitKey: string): CircleStands
  providerFailureReceipt(
    receipts: readonly HolderReconciliationReceipt[],
    target: string,
    episode: RecordedProviderFailure,
  ): (ProviderFailureReconciliationEvent & { readonly at: number }) | undefined
  providerFailureRecipients(
    holder: string,
    episode: RecordedProviderFailure,
    newest?: boolean,
  ): { recipients: Map<string, ProviderFailureRecipient>; complete: boolean }
  reconciliationStoppedByPerson(target: string): boolean
}

type ReconciliationNoticesDeps = {
  readonly store: Pick<
    SessionStore,
    | 'lastAskToStop'
    | 'messagesWaitingIn'
    | 'openPiecesOf'
    | 'piecesOwnedBy'
    | 'providerFailureEpisode'
    | 'reconciliationDelivery'
    | 'reconciliationReceipts'
    | 'reconciliationReceiptsForOwner'
    | 'recordedOne'
    | 'routedRequestsOf'
    | 'whenAPersonLastWrote'
    | 'workById'
  >
}

/** Whether a person asked this conversation to stop and has written nothing to it since. */
export function aPersonsStopStands(
  store: Pick<SessionStore, 'lastAskToStop' | 'whenAPersonLastWrote'>,
  target: string,
  unread: RowsUnread,
): boolean {
  const stop = store.lastAskToStop(target, unread)
  return stop?.by === 'a-person' && (store.whenAPersonLastWrote(target) ?? -1) <= stop.at
}

/**
 * Whether a person asked this conversation to stop and no words have reached it since, anyone's. A
 * turn its provider starts by itself brings none, nor does a cut turn that goes on by itself after a
 * sign-in change. `stops` names which asks to stop count, `written` the place in its record of the
 * newest words that wait for it.
 */
export function noWordsSinceAPersonsStop(
  store: Pick<SessionStore, 'lastAskToStop' | 'newestOfType'>,
  target: string,
  stops?: StopsRead,
  written = -1,
): boolean {
  const stop = store.lastAskToStop(target, undefined, stops)
  if (stop?.by !== 'a-person') return false
  return Math.max(lastWordsToReachIt(store, target), written) < stop.ordinal
}

/** The latest input that brought words, even if an automatic continuation landed later. */
export function lastWordsToReachIt(
  store: Pick<SessionStore, 'newestOfType'>,
  target: string,
): number {
  let reached = store.newestOfType?.(target, 'user_turn')
  while (reached?.event.type === 'user_turn' && itGoesOnByItself(reached.event))
    reached = store.newestOfType?.(target, 'user_turn', reached.ordinal)
  return reached?.ordinal ?? -1
}

const itGoesOnByItself = (turn: UserTurnEvent): boolean =>
  turn.carriesOn === true || turn.appNotice === 'a-turn-continued-after-sign-in'

/** Reconciliation reads and the notices they drive. */
export class ReconciliationNotices {
  constructor(
    private readonly readDeps: () => ReconciliationNoticesDeps,
    private readonly host: ReconciliationNoticesHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): ReconciliationNoticesDeps {
    return this.readDeps()
  }

  reconciliationWaitProblem(
    work: WorkRow,
    on: WaitOn,
    by?: string | null,
    watched?: Set<string>,
    boundary?: { next: number },
  ): 'wait-target-ended' | 'wait-target-missing' | null {
    if (on.kind === 'time') {
      const archivedAt = this.host.archivedAt(work.owner)
      if (archivedAt !== null && archivedAt <= on.at) return null
      const now = this.host.now()
      if (on.at <= now) return 'wait-target-ended'
      // The reading holds until this wait ends.
      if (boundary !== undefined) boundary.next = Math.min(boundary.next, on.at)
      return null
    }
    if (on.kind === 'agent' && 'piece' in on) {
      const target = this.deps.store.workById(on.piece)
      if (target === null) return 'wait-target-missing'
      watched?.add(target.owner)
      if (target.parent === null) return null
      const unread = rowsUnreadOnce()
      const projected = this.host
        .windowIncidentReads()
        .waitTarget(target.owner, target.piece, unread)
      const state =
        projected === undefined
          ? (this.deps.store
              .piecesOwnedBy(target.owner, unread)
              .find((one) => one.piece === target.piece)?.state ?? null)
          : projected.state
      if (unread.count !== 0 || unread.ledgersSkipped !== 0)
        throw new Error('a wait target could not be read')
      return state === null
        ? 'wait-target-missing'
        : TASK_IS_OPEN[state]
          ? null
          : 'wait-target-ended'
    }
    if (on.kind === 'person' || (on.kind === 'agent' && 'request' in on)) {
      const unread = rowsUnreadOnce()
      const ids = new Set([
        work.owner,
        ...(work.givenBy === null ? [] : [work.givenBy]),
        ...(by == null ? [] : [by]),
      ])
      const requests = [...ids]
        .flatMap((id) => this.host.theIdsItStandsFor(id))
        .flatMap((id) => this.deps.store.routedRequestsOf(id, unread))
      if (unread.count !== 0 || unread.ledgersSkipped !== 0)
        throw new Error('a wait request could not be read')
      const request = requests.find((one) => one.requestId === on.request)
      if (request === undefined) return 'wait-target-missing'
      for (const id of new Set([
        request.askedBy,
        ...(request.parent === null ? [] : [request.parent]),
      ]))
        for (const actual of this.host.theIdsItStandsFor(id)) watched?.add(actual)
      if ((on.kind === 'person') !== (request.went.to === 'a-person')) return 'wait-target-missing'
      return REQUEST_IS_OPEN[request.state] ? null : 'wait-target-ended'
    }
    if (on.kind === 'event') {
      const session = this.host.slots().get(work.owner)?.session ?? null
      if ('background' in on)
        return session?.background.running.some((one) => one.id === on.background)
          ? null
          : 'wait-target-missing'
      return (session?.scheduled ?? this.host.wakeUps().get(work.owner)?.level)?.jobs.some(
        (one) => one.id === on.job,
      )
        ? null
        : 'wait-target-missing'
    }
    return 'wait-target-missing'
  }

  /** A person's Stop stays in force until newer words from a person arrive. */
  reconciliationMayWake(target: string): boolean {
    if (
      this.host.launches().closed ||
      this.host.keptStopped(target) ||
      this.host.workRunningElsewhere().has(target)
    )
      return false
    if (this.deps.store.recordedOne(target) === null) return false
    return !this.host.reconciliationStoppedByPerson(target)
  }

  reconciliationStoppedByPerson(target: string): boolean {
    const unread = rowsUnreadOnce()
    const stands = aPersonsStopStands(this.deps.store, target, unread)
    if (unread.count !== 0 || unread.ledgersSkipped !== 0)
      throw new Error('the last Stop could not be read')
    return stands
  }

  keepReconciliation(
    owner: string,
    event: WorkReconciliationEvent | ProviderFailureReconciliationEvent,
  ): boolean {
    try {
      const slot = this.host.slots().get(owner)
      if (slot !== undefined && slot.session === null) return false
      if (event.kind === 'provider-turn-failed') {
        if (this.host.startupRepairs().has(owner)) return false
        let landed = false
        this.host.writeIntoItsLedger(owner, event, () => {
          landed = true
        })
        return landed
      }
      this.host.writeIntoItsLedger(owner, receiptAsKept(event))
      return this.deps.store
        .reconciliationReceipts(owner, event.piece)
        .some(
          (one) =>
            one.incident === event.incident &&
            one.step === event.step &&
            one.outcome === event.outcome,
        )
    } catch (error) {
      console.warn(`runtime host could not record a work reminder: ${errorMessage(error)}`)
      return false
    }
  }

  reconciliationWords(piece: ReconciliationPiece, receipt: ReconciliationReceipt): string {
    const descriptions: Partial<Record<WorkIncident['kind'], string>> = {
      'wait-needs-classification': 'its wait names nothing that ends it',
      'wait-target-ended': 'what it waited on has ended',
      'wait-target-missing': 'what it waited on is no longer available',
      'notice-not-delivered': 'its notice could not be delivered',
      'recovery-failed': 'its recovery failed',
      'recovery-declined': 'its recovery was declined',
    }
    const circle =
      receipt.kind === 'wait-circular' && receipt.other !== undefined
        ? `This and ${receipt.other} wait on each other`
        : undefined
    const cause =
      receipt.cause === undefined
        ? (circle ?? descriptions[receipt.kind] ?? 'its work needs attention')
        : theStallAndItsAsk(
            receipt.cause,
            theAskNamed(
              piece.stalledBy ?? null,
              (id) => piece.nameOf?.(id) ?? AN_AGENT_THIS_APP_CANNOT_NAME,
              receipt.target ?? piece.holder,
            ),
          )
    if (receipt.step === 'giver')
      return `${piece.label} still needs attention: ${piece.nameOf?.(piece.holder) ?? AN_AGENT_THIS_APP_CANNOT_NAME} didn't settle it after a reminder (${cause}). Follow it up with them, or close it and give it again.`
    if (receipt.due === true)
      return `${piece.label}: the time it was waiting for has come. Carry on with it, or say what it waits on now with update_work (on).`
    if (receipt.cause === 'turn_ended')
      return `${piece.label} needs attention: ${cause}. If your last message already gave the finished result, hand it back now with reply_to_parent and don't repeat it. A question asked in chat is not tracked. Use ask_question for a question, request_action for an action the person must take, or update_work with on to record what it waits on. Otherwise carry on with it or finish it.`
    return `${piece.label} needs attention: ${cause}. If your last message already gave the finished result, hand it back now with reply_to_parent and don't repeat it. Carry on with it, finish it, or say what it waits on with update_work (on).`
  }

  async deliverReconciliation(
    piece: ReconciliationPiece,
    receipt: ReconciliationReceipt,
  ): Promise<boolean> {
    if (
      receipt.step === 'holder' &&
      (receipt.kind === 'recovery-failed' || receipt.kind === 'recovery-declined')
    )
      return false
    // A failed service handover stays stopped; a reminder must not replay its brief.
    if (
      receipt.step === 'holder' &&
      receipt.kind === 'notice-not-delivered' &&
      this.host.itIsAService(piece.holder)
    )
      return false
    const target = receipt.target
    if (
      target === undefined ||
      receipt.messageId === undefined ||
      !this.host.reconciliationMayWake(target)
    )
      return false
    const current = this.host
      .reconciliationReading(piece.piece)
      .rows.find((one) => one.piece === piece.piece)
    const circleKey = piece.issue?.kind === 'wait-circular' ? receipt.waitKey : undefined
    if (
      !aStepStillNeedsItsNotice(current, circleKey, (row, key) => this.host.aCircleStands(row, key))
    )
      return false
    const kept =
      this.deps.store
        .messagesWaitingIn(target)
        .some((one) => one.messageId === receipt.messageId) ||
      (await new Promise<boolean>((resolve) =>
        this.host.holdUntilItStarts(
          target,
          this.host.reconciliationWords(piece, receipt),
          {
            appNotice: 'a-work-wait-needs-attention',
            aboutPiece: { piece: piece.piece, label: piece.label },
          },
          'notice',
          (where) => resolve(where !== 'nowhere'),
          receipt.messageId,
        ),
      ))
    if (!kept) return false
    if (this.host.runsNow(target) && !this.host.startsInFlight().has(target)) return true
    const accepted = await this.host.wakeReconciliationRecipient(target, () =>
      this.host.reconciliationNoticeStillGoes(target, receipt.messageId!, piece.piece),
    )
    if (!accepted) {
      // The quit refused this start, not the holder: the reminder stays queued for the next launch.
      if (this.host.launches().closed) return false
      const progress = this.deps.store.reconciliationDelivery(target, receipt.messageId)
      if (progress === 'running' || progress === 'turn-ended') return true
      this.retractReconciliationNotice(target, receipt.messageId)
    }
    return accepted
  }

  async wakeReconciliationRecipient(
    target: string,
    stillGoes: () => boolean,
    onStartFailure?: (error: unknown) => void,
  ): Promise<boolean> {
    // The same paced start chain as restart wakes admits one provider at a time.
    const wake = this.host.restartWakes().then(async () => {
      const wait =
        this.host.lastPacedStart() + AT_ONCE_START_GAPS * this.host.startGapMs() - performance.now()
      if (wait > 0)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, wait)
          timer.unref?.()
        })
      if (!this.host.reconciliationMayWake(target)) return false
      if (!stillGoes()) return false
      try {
        await this.host.ensureRunning(target, null)
        return true
      } catch (error) {
        onStartFailure?.(error)
        return false
      } finally {
        this.host.setLastPacedStart(performance.now())
      }
    })
    this.host.setRestartWakes(
      wake.then(
        () => undefined,
        () => undefined,
      ),
    )
    try {
      return await wake
    } catch {
      return false
    }
  }

  private retractReconciliationNotice(target: string, messageId: string): void {
    const session = this.host.slots().get(target)?.session ?? null
    const queued = session?.mailbox.find((one) => one.id === messageId)
    const detail = NOTICE_MEANS['a-work-wait-needs-attention']
    if (session !== null && queued !== undefined) {
      this.host.takeQueuedBack(session, queued, { reason: 'retracted', detail })
      return
    }
    const waiting = this.deps.store
      .messagesWaitingIn(target)
      .find((one) => one.messageId === messageId)
    if (waiting === undefined) return
    this.host.writeIntoItsLedger(target, {
      type: 'message_unqueued',
      messageId,
      reason: 'retracted',
      text: waiting.text,
      detail,
      ...waiting.authorship,
    })
    const left = (this.host.heldAtAStop().get(target) ?? []).filter((one) => one.id !== messageId)
    if (left.length === 0) this.host.heldAtAStop().delete(target)
    else this.host.heldAtAStop().set(target, left)
  }

  reconciliationNoticeStillGoes(target: string, messageId: string, piece?: string): boolean {
    try {
      if (piece === undefined || !this.host.reconciliationMayWake(target)) return false
      const work = this.deps.store.workById(piece)
      if (work === null) return false
      const episode = currentIncident(this.deps.store.reconciliationReceipts(work.owner, piece))
      const active = episode.at(-1)
      if (
        active === undefined ||
        active.target !== target ||
        active.messageId !== messageId ||
        (active.step !== 'holder' && active.step !== 'giver')
      )
        return false
      const current = this.host.reconciliationReading(piece).rows.find((one) => one.piece === piece)
      if (current?.issue === null) {
        const said = this.deps.store
          .openPiecesOf(work.owner)
          .find((one) => one.piece === piece)?.statusLine
        if (said !== undefined && said !== null && said.by === work.owner && said.at >= active.at)
          return false
      } else if (current?.issue?.waitKey !== undefined && current.issue.waitKey !== active.waitKey)
        return false
      return aStepStillNeedsItsNotice(current, circleKeyOf(episode), (row, key) =>
        this.host.aCircleStands(row, key),
      )
    } catch {
      return false
    }
  }

  providerFailureNoticeStillGoes(target: string, messageId: string, holder: string): boolean {
    try {
      if (!this.host.reconciliationMayWake(target)) return false
      const receipts = this.deps.store.reconciliationReceiptsForOwner(holder)
      const receipt = [...receipts]
        .reverse()
        .find((one) => one.kind === 'provider-turn-failed' && one.messageId === messageId)
      if (receipt?.kind !== 'provider-turn-failed' || receipt.outcome !== 'planned') return false
      const refused = this.refusedTurnForNotice(holder, receipt.episode)
      if (refused === null) return false
      const audience = this.host.providerFailureRecipients(holder, refused.episode, refused.newest)
      return audience.complete && audience.recipients.has(target)
    } catch {
      return false
    }
  }

  /**
   * The refused turn a notice is about. An asker is told only while it is the newest, a giver while
   * no newer turn has worked; a message's or an answer's sender is told of it even then, since it
   * stays refused.
   */
  refusedTurnForNotice(
    holder: string,
    at: ProviderFailureAt,
  ): { readonly episode: RecordedProviderFailure; readonly newest: boolean } | null {
    const newest = this.deps.store.providerFailureEpisode(holder)
    if (
      typeof newest !== 'string' &&
      newest.generation === at.generation &&
      newest.terminalOrdinal === at.terminalOrdinal
    )
      return { episode: newest, newest: true }
    const episode = this.deps.store.providerFailureEpisode(holder, undefined, undefined, at)
    if (typeof episode === 'string') return null
    return { episode: { ...episode, asks: [] }, newest: typeof newest !== 'string' }
  }

  providerFailureReceipt(
    receipts: readonly HolderReconciliationReceipt[],
    target: string,
    episode: RecordedProviderFailure,
  ): (ProviderFailureReconciliationEvent & { readonly at: number }) | undefined {
    for (let at = receipts.length - 1; at >= 0; at--) {
      const receipt = receipts[at]
      if (
        receipt?.kind === 'provider-turn-failed' &&
        this.host.theOneInItsPlace(receipt.target) === target &&
        receipt.episode.generation === episode.generation &&
        receipt.episode.terminalOrdinal === episode.terminalOrdinal
      )
        return receipt
    }
    return undefined
  }

  providerFailureRecipients(holder: string, episode: RecordedProviderFailure, newest = true) {
    const recipients = new Map<string, ProviderFailureRecipient>()
    const forRecipient = (id: string): ProviderFailureRecipient => {
      const target = this.host.theOneInItsPlace(id)
      const found = recipients.get(target)
      if (found !== undefined) return found
      const recipient = {
        pieces: new Map<string, string>(),
        questions: new Set<string>(),
        sent: [] as string[],
      }
      recipients.set(target, recipient)
      return recipient
    }
    const unread = rowsUnreadOnce()
    const pieces = newest ? this.deps.store.openPiecesOf(holder, unread) : []
    if (unread.count === 0 && unread.ledgersSkipped === 0) {
      for (const piece of pieces) {
        if (
          piece.giver !== null &&
          piece.providerTurnFailure?.turnOrdinal === episode.terminalOrdinal
        )
          forRecipient(piece.giver).pieces.set(piece.piece, `${piece.label} · ${piece.title}`)
      }
    }

    const currentHolder = this.host.theOneInItsPlace(holder)
    const askerReads = new Map<string, readonly RoutedRequest[]>()
    for (const { asker, requestId } of newest ? episode.asks : []) {
      let routes = askerReads.get(asker)
      if (routes === undefined) {
        const before = unread.count + unread.ledgersSkipped
        const read = this.deps.store.routedRequestsOf(asker, unread)
        routes = before === unread.count + unread.ledgersSkipped ? read : []
        askerReads.set(asker, routes)
      }
      if (
        routes.some(
          (route) =>
            route.requestId === requestId &&
            route.askedBy === asker &&
            route.parent !== null &&
            this.host.theOneInItsPlace(route.parent) === currentHolder &&
            route.went.to !== 'a-person' &&
            route.escalatedAt === null &&
            REQUEST_IS_OPEN[route.state],
        )
      )
        forRecipient(asker).questions.add(requestId)
    }
    // Senders hear of a refusal within the age a restart's stopped work is told of, no older.
    if (this.host.now() - episode.endedAt <= RESTART_STOPPED_WITHIN_MS)
      for (const { from, words } of episode.sent) forRecipient(from).sent.push(`“${words}”`)
    return { recipients, complete: unread.count === 0 && unread.ledgersSkipped === 0 }
  }
}
