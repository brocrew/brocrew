import { errorMessage } from '@brobot2/runtime/wire-values'
import type { PerAnswerReads } from './per-answer-reads'
import type { RuntimeHostDeps } from '../host-dependencies'
import type {
  WindowIncidentReads,
  WindowReadCache,
  WindowReadQuery,
  WindowReadResult,
} from '../../database/index'
import { noWordsSinceAPersonsStop, ReconciliationNotices } from './reconciliation-notices'
import { describeConversation } from '../../../shared/conversation-address'
import { toldOf } from '../../../shared/stalled-work'
import type { ProviderFailureEvidence } from '../../db/session-store'
import type { StateLedger, WorkOutOf } from '../work-records'
import { WorkReconciler, type CircleStands, type ReconciliationPiece } from '../work-reconciliation'
import type {
  HolderReconciliationReceipt,
  ProviderFailureReconciliationEvent,
  WorkRecoveryEvent,
  ReconciliationReceipt,
  WorkReconciliationEvent,
} from '../../../shared/reconciliation-contracts'
import { providerFailureDiagnosis } from '../../../shared/work-reconciliation'
import { randomUUID } from 'node:crypto'
import { type Provider } from '@brobot2/shared'
import { agentName } from '../../../shared/runtime-ipc'
import { workRunningElsewhere } from '../live-hosts'
import type { QueuedMessageEvent } from '../../../shared/conversation-events'
import type { StateWork } from '../../../shared/task-contracts'
import { ledgersSkippedOf, skipTheLedger } from '../../db/session-store'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import type { SessionStore, WaitingMessage, WorkRow } from '../../db/session-store'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { AgentStatusRead } from '../tool-families/host'
import { AN_AGENT_THIS_APP_CANNOT_NAME } from '../reply-rails'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { composeWhatEachPieceIsWaitingOn } from '../../../shared/task-wait-vocabulary'
import type { WaitOn } from '../../../shared/task-contracts'
import type { PieceRow } from '../../../shared/task-contracts'
import { openQuestionsByWork } from '../../../shared/questions'
import { NOTICE_MEANS } from '../../../shared/app-notice'
import type { WorkIncident } from '../../../shared/work-incidents'
import { aPersonsOwnWords } from '../../../shared/a-persons-own-words'
import type { QueuedMessage } from '../queued-message'
import { type CutRecord } from '../../turns-the-app-cut-file'
import { type WhereHeldWordsWait, type HowItWasTakenBack } from './deliveries'
import { type RecordedProviderFailure, type HostedSession } from './hosted-session'
import { FIRST_BRIEF_OBSERVATION_MS } from './wakes-and-restarts'
import { type SessionSlot, onItsWayOut } from './session-slot'
import type { LaunchRegistry } from '../launch-registry'
import type { GiveWorkDoors } from './give-work-doors'
import type { HeldQueue } from './held-queue'
import type { WakeUpRuns } from './wake-up-runs'
import type { LedgerWrites } from './ledger-writes'

type ReconciliationDeps = Pick<RuntimeHostDeps, 'store'>

/** What Reconciliation reaches in RuntimeHost, each read only when called. */
interface ReconciliationHost {
  afterWhatArrivedFirst<T>(sessionId: string, deliver: () => Promise<T>): Promise<T>
  holdUntilItStarts: LedgerWrites['holdUntilItStarts']
  itsResultWaitsForItsNextStart(
    owner: string,
    on: WaitOn,
    held: () => readonly WaitingMessage[],
  ): boolean
  limitAccountOf(conversation: string, at: number): string | null
  nothingIsOnItsWayTo(holder: string, answer?: RowsUnread): boolean
  oneStateLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => StateLedger
  oneStateWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf<StateWork>
  oneWaitReadPerAnswer: PerAnswerReads['oneWaitReadPerAnswer']
  prepareTextForSend: GiveWorkDoors['prepareTextForSend']
  questionConversation(conversation: string): ReturnType<typeof describeConversation>
  reconciliationMayWake(target: string): boolean
  reconciliationStoppedByPerson(target: string): boolean
  takeQueuedBack(session: HostedSession, queued: QueuedMessage, why?: HowItWasTakenBack): void
  tellGiverOfItsUnstartedBrief: WakeUpRuns['tellGiverOfItsUnstartedBrief']
  theOneInItsPlace(sessionId: string): string
  theReplyIsOnItsWay(owner: string, on: WaitOn): boolean
  theResetALimitsCutWaitsFor(provider: Provider, record: CutRecord, readTheWalls?: boolean): number
  theResetItWaitsFor(provider: Provider, account?: string | null): number | null
  unsentCutOf(owner: string): CutRecord | undefined
  waitsForAMessage(conversation: string): boolean
  wakeReconciliationRecipient(target: string, stillGoes: () => boolean): Promise<boolean>
  whyItNoLongerGoes: HeldQueue['whyItNoLongerGoes']
  workRunningElsewhere(): ReturnType<typeof workRunningElsewhere>
  aReopenIsBeingDecidedFor(): Map<string, number>
  goesOnAfterResume(conversation: string): boolean
  launches(): LaunchRegistry
  now(): () => number
  reconciliationNotices(): ReconciliationNotices
  reopeningForWhatWaited(): Set<string>
  slots(): Map<string, SessionSlot>
  upSince(): number
  workReconciler(): WorkReconciler | undefined
  windowReading(): {
    cache: Pick<WindowReadCache, 'readAtStamp'>
    incidents: Pick<WindowIncidentReads, 'run'>
  }
}

/** Reading what each piece of work is waiting on, and telling its holder, its giver and then a person when a wait has gone wrong. */
export class Reconciliation {
  constructor(
    private readonly readDeps: () => ReconciliationDeps,
    private readonly host: ReconciliationHost,
  ) {}

  private get deps(): ReconciliationDeps {
    return this.readDeps()
  }

  reconciliationPiecesForHolders(
    holders: ReadonlySet<string>,
    snapshot?: Extract<WindowReadResult, { kind: 'reconciliation-folds' }>,
  ): readonly ReconciliationPiece[] {
    if (this.host.launches().closed) return []
    const read = () => this.reconciliationReading(undefined, holders).rows
    const rows =
      snapshot === undefined ? read() : this.host.windowReading().incidents.run(read, snapshot)
    const abandonments = this.reconcileFirstBriefNotices(rows)
    return rows.filter((row) => !abandonments.has(row.piece))
  }

  async prepareHolders() {
    const read = await this.host
      .windowReading()
      .cache.readAtStamp({ kind: 'reconciliation-owners' })
    if (read === undefined) return undefined
    const { result } = read
    if (result.kind !== 'reconciliation-owners') return undefined
    return () => {
      if (this.host.launches().closed) return []
      return read.unmoved() ? result.owners : undefined
    }
  }

  /** With `partly`, a reply overtaken by writes still answers what those writes left alone. */
  async preparePieces(holders: ReadonlySet<string>, partly = false) {
    const cuts = [...holders].flatMap((holder): [string, string][] => {
      const cut = this.host.unsentCutOf(holder)
      return cut === undefined ? [] : [[holder, cut.turn]]
    })
    const query: WindowReadQuery = {
      kind: 'reconciliation-folds',
      holders: [...holders],
      ...(cuts.length === 0 ? {} : { cuts }),
    }
    const read = await this.host.windowReading().cache.readAtStamp(query)
    if (read === undefined) return undefined
    const { result } = read
    if (
      result.kind !== 'reconciliation-folds' ||
      result.owners.length !== holders.size ||
      result.owners.some((owner, index) => owner.sessionId !== query.holders[index])
    )
      return undefined
    // What of the reply is still current: all of it, or with `partly` the reads no write touched
    // since; the rest is read here.
    const current = () => {
      if (read.unmoved()) return result
      return partly ? read.untouched() : undefined
    }
    // WorkReconciler invokes this after its await, immediately before applying the result.
    return () => {
      if (this.host.launches().closed) return []
      const before = current()
      if (before === undefined) return undefined
      this.host
        .windowReading()
        .incidents.run(() => this.reconcileProviderFailureNotices(holders), before)
      // A failure notice recorded just now moves the writer, so what it touched is read here.
      const after = current()
      return after === undefined
        ? this.reconciliationPiecesForHolders(holders)
        : this.reconciliationPiecesForHolders(holders, after)
    }
  }

  /** One canonical read per holder, including roots whose waits are not folded pieces. */
  reconciliationReading(
    onlyPiece?: string,
    holders?: ReadonlySet<string>,
    boundary?: { next: number },
  ) {
    const unread = rowsUnreadOnce()
    const rows: (ReconciliationPiece & {
      work: WorkRow
      title: string | null
      validWait: boolean
      recoveryIncident?: Pick<WorkIncident, 'kind' | 'since' | 'recovery'> | null
    })[] = []
    const named = onlyPiece === undefined ? null : this.deps.store.workById(onlyPiece)
    const owners =
      onlyPiece === undefined
        ? (holders ?? new Set(this.deps.store.reconciliationOwners()))
        : new Set(named === null ? [] : [named.owner])
    const all =
      onlyPiece === undefined
        ? this.deps.store.reconciliationWork(owners, unread)
        : named === null
          ? []
          : [named]
    const grouped = new Map<string, WorkRow[]>()
    for (const row of all) {
      const own = grouped.get(row.owner) ?? []
      own.push(row)
      grouped.set(row.owner, own)
    }
    const elsewhere = this.host.workRunningElsewhere()
    const driven = new Map<string, readonly string[]>()
    const logins = new Map<string, WorkRecoveryEvent | null>()
    for (const owner of owners) {
      if (!grouped.has(owner)) continue
      const local = rowsUnreadOnce()
      const note = (ordinal: Parameters<ReturnType<typeof local.in>>[0]) => {
        local.in(owner)(ordinal)
        unread.in(owner)(ordinal)
      }
      try {
        const counting = {
          in: (id: string) => (ordinal: Parameters<typeof note>[0]) => {
            local.in(id)(ordinal)
            unread.in(id)(ordinal)
          },
          get count() {
            return local.count
          },
          get ledgersSkipped() {
            return local.ledgersSkipped
          },
        }
        const ledgerOf = this.host.oneStateLedgerReadPerAnswer(counting)
        const givenOf = this.host.oneStateWorkOutReadPerAnswer(counting)
        const outstanding = this.host.oneWaitReadPerAnswer(counting, ledgerOf, givenOf)(owner)
        const held = new Map(
          composeWhatEachPieceIsWaitingOn(
            this.deps.store.openPiecesOf(owner, counting),
            () => outstanding,
          ).map((one) => [one.piece, one]),
        )
        const drivingNow = !this.host.nothingIsOnItsWayTo(owner, counting)
        const reopening =
          this.host.aReopenIsBeingDecidedFor().has(owner) ||
          this.host.reopeningForWhatWaited().has(owner) ||
          this.host.slots().get(owner)?.session?.reopeningOnTheCurrentSignIn === true
        let heldForIt: readonly WaitingMessage[] | undefined
        const heldOnce = () => (heldForIt ??= this.deps.store.messagesWaitingIn(owner, counting))
        let stoppedByPerson: boolean | undefined
        let failureNoticePieces: ReadonlySet<string> | undefined
        for (const work of grouped.get(owner) ?? []) {
          const folded = held.get(work.piece)
          const completeRoot =
            work.parent === null ? this.deps.store.turnBlockRootLines(work.piece) : null
          const root = completeRoot === null ? null : this.deps.store.rootLines(work.piece)
          const line = root?.statusLine ?? folded?.statusLine ?? null
          const watched = new Set<string>()
          const waitProblem =
            line?.waiting === true && line.on !== undefined
              ? this.reconciliationWaitProblem(work, line.on, line.by, watched, boundary)
              : null
          const itsReplyIsOnItsWay =
            waitProblem === 'wait-target-ended' &&
            line?.on !== undefined &&
            this.host.theReplyIsOnItsWay(owner, line.on)
          const itsResultWaitsForAStart =
            drivingNow &&
            waitProblem === 'wait-target-ended' &&
            line?.on !== undefined &&
            this.host.itsResultWaitsForItsNextStart(owner, line.on, heldOnce)
          const one: ReconciliationPiece & {
            work: WorkRow
            title: string | null
            validWait: boolean
            recoveryIncident?: Pick<WorkIncident, 'kind' | 'since' | 'recovery'> | null
          } = {
            work,
            piece: work.piece,
            label: work.label,
            holder: owner,
            giver: work.givenBy,
            ...(folded?.messageId != null && folded.briefHandedOver !== true
              ? { unhandedBrief: folded.messageId }
              : {}),
            stalledBy: folded?.stalledBy ?? null,
            title: root?.title ?? folded?.title ?? work.title,
            disposition: 'unknown',
            issue: null,
            validWait: false,
            ...(watched.size === 0 ? {} : { waitsFor: [...watched] }),
            ...(waitProblem === null && line?.waiting === true && line.on?.kind === 'time'
              ? { waitDeadline: line.on.at }
              : {}),
          }
          if (work.parent === null ? root === null : folded === undefined) note('the-whole-ledger')
          if (
            local.count !== 0 ||
            local.ledgersSkipped !== 0 ||
            elsewhere.has(owner) ||
            (work.parent === null ? root === null : folded === undefined)
          ) {
            rows.push(one)
            continue
          }
          if (folded !== undefined && !TASK_IS_OPEN[folded.state]) {
            rows.push({ ...one, disposition: 'ended' })
            continue
          }
          if (
            folded?.providerTurnFailure !== undefined &&
            folded.giver !== null &&
            (failureNoticePieces ??= this.piecesCoveredByProviderFailureNotice(owner)).has(
              work.piece,
            )
          ) {
            rows.push({ ...one, disposition: 'waiting' })
            continue
          }
          // The upgrade cut covers only already-told stalls from the old holder ledger.
          if (
            folded?.state === 'stalled' &&
            line?.waiting !== true &&
            work.givenBy !== null &&
            (folded.stalledBecause === 'turn_ended'
              ? this.deps.store.legacyOrdinaryStallWasReported(owner, work.piece, work.givenBy)
              : this.deps.store
                  .workReportedTo(work.givenBy)
                  .has(toldOf(work.piece, folded.stalledBecause)))
          ) {
            rows.push(one)
            continue
          }
          const timedWaitSetAt =
            line?.waiting === true && line.on?.kind === 'time' && waitProblem !== null
              ? line.at
              : null
          const heldByThePerson = outstanding.aPerson && timedWaitSetAt === null
          const asked =
            timedWaitSetAt === null ? null : { ledger: ledgerOf(owner), since: timedWaitSetAt }
          const heldByAnAnswer =
            asked === null
              ? outstanding.answers.has(work.piece)
              : (
                  openQuestionsByWork(asked.ledger.routings, asked.ledger.raised).get(work.piece) ??
                  []
                ).some((one) => one.at >= asked.since)
          const heldByAChild =
            asked === null
              ? outstanding.childrenOpen.has(work.piece)
              : givenOf(owner).some(
                  (one) => one.parent === work.piece && one.givenAt >= asked.since,
                )
          const heldByAFoldedWait =
            folded?.state.startsWith('waiting-on-') === true &&
            folded.state !== 'waiting-on-purpose' &&
            folded.state !== 'waiting-on-an-answer' &&
            folded.state !== 'waiting-on-a-person' &&
            folded.state !== 'waiting-on-a-worker'
          const circleLinks = (): Pick<ReconciliationPiece, 'links'> => {
            const marked = line?.waiting === true && line.revision !== undefined ? line : null
            const onAPiece =
              marked?.on?.kind === 'agent' && 'piece' in marked.on && waitProblem === null
                ? marked.on.piece
                : undefined
            if (onAPiece === undefined && !heldByAChild) return {}
            const children = heldByAChild
              ? givenOf(owner).filter(
                  (given) => given.parent === work.piece && TASK_IS_OPEN[given.state],
                )
              : []
            return {
              links: {
                driving: drivingNow || reopening || itsReplyIsOnItsWay,
                waitsOnMore:
                  heldByThePerson ||
                  heldByAnAnswer ||
                  heldByAFoldedWait ||
                  (line?.waiting === true &&
                    onAPiece === undefined &&
                    (line.on === undefined || waitProblem === null)),
                ...(onAPiece === undefined || marked === null
                  ? {}
                  : {
                      waitsOnPiece: onAPiece,
                      line: { key: `${owner}:${marked.revision}`, at: marked.at },
                    }),
                ...(heldByAChild ? { waitsOnChildren: children.map((given) => given.piece) } : {}),
                childKeyStem: `${owner}:${marked === null ? '' : `${marked.revision}:`}child:`,
              },
            }
          }
          if (heldByThePerson || heldByAnAnswer || heldByAChild || heldByAFoldedWait) {
            rows.push({ ...one, disposition: 'waiting', validWait: true, ...circleLinks() })
            continue
          }
          let issue: ReconciliationPiece['issue'] = null
          if (line?.waiting === true) {
            if (line.on === undefined) issue = { kind: 'wait-needs-classification', since: line.at }
            else {
              const problem = waitProblem
              if (problem === null) {
                rows.push({ ...one, disposition: 'waiting', validWait: true, ...circleLinks() })
                continue
              }
              issue = {
                kind: problem,
                since: line.at,
                ...(line.on.kind === 'time' ? { due: true as const } : {}),
              }
            }
          } else if (folded?.state.startsWith('waiting-on-')) {
            rows.push({ ...one, disposition: 'waiting', validWait: true })
            continue
          } else if (
            folded?.stalledBecause != null &&
            folded.stalledAt !== null &&
            (line?.by !== 'this-app' || folded.stalledAt > line.at) &&
            (work.givenBy === null ||
              folded.stalledBecause === 'message_never_sent' ||
              folded.stalledBecause === 'turn_ended')
          ) {
            issue = {
              kind:
                folded.stalledBecause === 'message_never_sent' ? 'notice-not-delivered' : 'stopped',
              cause: folded.stalledBecause,
              since: folded.stalledAt,
            }
          }
          if (issue !== null && line?.waiting === true && line.revision !== undefined)
            issue = {
              ...issue,
              waitKey: `${owner}:${this.deps.store.theActiveGeneration(owner)}:${line.revision}`,
            }
          const recovery = this.recoveryForPiece(work, driven, logins)
          const recovering = recovery?.kind === 'recovery-pending'
          if (recovery !== null && !recovering) {
            const cause = this.host.waitsForAMessage(owner)
              ? 'cut_off_in_a_row'
              : folded?.stalledBecause
            issue = {
              kind: recovery.kind,
              since: recovery.since,
              ...(cause == null ? {} : { cause }),
            }
          }
          const driving =
            recovering ||
            reopening ||
            (drivingNow && !itsResultWaitsForAStart) ||
            itsReplyIsOnItsWay
          rows.push({
            ...one,
            issue,
            recoveryIncident: recovery,
            ...(issue !== null &&
            (stoppedByPerson ??= this.host.reconciliationStoppedByPerson(owner))
              ? { stoppedByPerson: true }
              : {}),
            disposition:
              local.count !== 0 || local.ledgersSkipped !== 0
                ? 'unknown'
                : driving
                  ? 'working'
                  : issue === null
                    ? 'waiting'
                    : 'unresolved',
          })
        }
      } catch (error) {
        skipTheLedger(owner, error, note)
      }
    }
    const neededNames = new Set<string>()
    for (const row of rows) {
      if (row.disposition === 'ended' || row.disposition === 'unknown') continue
      neededNames.add(row.holder)
      if (row.giver !== null) neededNames.add(row.giver)
      if (row.stalledBy?.asker != null) neededNames.add(row.stalledBy.asker)
    }
    let names: ReadonlyMap<string, string> | undefined
    const nameOf = (conversation: string): string => {
      // One narrow lookup only when this pass actually composes a notice.
      names ??= new Map(
        this.deps.store
          .reconciliationNames([...neededNames])
          .map((row) => [row.conversation, agentName(row.slug, [row])]),
      )
      return names.get(conversation) ?? AN_AGENT_THIS_APP_CANNOT_NAME
    }
    return {
      rows: rows.map((row) => ({ ...row, nameOf })),
      walk: 'every-conversation-that-holds-work' as const,
      ledgers: owners.size,
      rowsUnread: unread.count,
      ...ledgersSkippedOf(unread.ledgersSkipped),
    }
  }

  reconciliationWaitProblem(
    work: WorkRow,
    on: WaitOn,
    by?: string | null,
    watched?: Set<string>,
    boundary?: { next: number },
  ): 'wait-target-ended' | 'wait-target-missing' | null {
    return this.host
      .reconciliationNotices()
      .reconciliationWaitProblem(work, on, by, watched, boundary)
  }

  /** Card 589: how the circle this piece's incident is keyed by stands, the piece as read now. */
  aCircleStands(piece: string, waitKey: string, current: ReconciliationPiece): CircleStands {
    return this.host.workReconciler()?.howItStands(piece, waitKey, current) ?? 'broken'
  }

  keepReconciliation(
    owner: string,
    event: WorkReconciliationEvent | ProviderFailureReconciliationEvent,
  ): boolean {
    return this.host.reconciliationNotices().keepReconciliation(owner, event)
  }

  deliverReconciliation(
    piece: ReconciliationPiece,
    receipt: ReconciliationReceipt,
  ): Promise<boolean> {
    return this.host.reconciliationNotices().deliverReconciliation(piece, receipt)
  }

  reconciliationNoticeStillGoes(target: string, messageId: string, piece?: string): boolean {
    return this.host.reconciliationNotices().reconciliationNoticeStillGoes(target, messageId, piece)
  }

  providerFailureNoticeStillGoes(target: string, messageId: string, holder: string): boolean {
    return this.host
      .reconciliationNotices()
      .providerFailureNoticeStillGoes(target, messageId, holder)
  }

  plannedNoticeGoesAgain(
    prior: ProviderFailureReconciliationEvent & { readonly at: number },
    progress: ReturnType<SessionStore['providerFailureNoticeProgress']>,
  ): boolean {
    return progress === 'retracted' || (progress === 'missing' && prior.at < this.host.upSince())
  }

  providerFailureReceipt(
    receipts: readonly HolderReconciliationReceipt[],
    target: string,
    episode: RecordedProviderFailure,
  ): (ProviderFailureReconciliationEvent & { readonly at: number }) | undefined {
    return this.host.reconciliationNotices().providerFailureReceipt(receipts, target, episode)
  }

  providerFailureRecipients(
    holder: string,
    episode: RecordedProviderFailure,
    newest?: boolean,
  ): ReturnType<ReconciliationNotices['providerFailureRecipients']> {
    return this.host.reconciliationNotices().providerFailureRecipients(holder, episode, newest)
  }

  piecesCoveredByProviderFailureNotice(holder: string): ReadonlySet<string> {
    const pieces = new Set<string>()
    try {
      const episode = this.deps.store.providerFailureEpisode(holder)
      if (typeof episode === 'string') return pieces
      const audience = this.providerFailureRecipients(holder, episode)
      if (audience.complete)
        for (const recipient of audience.recipients.values())
          for (const piece of recipient.pieces.keys()) pieces.add(piece)
      // While turns keep being refused, a reminder of a piece told of before is one more refused turn.
      const receipts = this.deps.store.reconciliationReceiptsForOwner(holder)
      for (const { piece, giver, providerTurnFailure } of this.deps.store.openPiecesOf(holder)) {
        if (giver === null || providerTurnFailure === undefined) continue
        const target = this.host.theOneInItsPlace(giver)
        const its = { ...episode, terminalOrdinal: providerTurnFailure.turnOrdinal }
        const told = this.providerFailureReceipt(receipts, target, its)
        if (told === undefined) continue
        const progress = this.deps.store.providerFailureNoticeProgress(target, told.messageId)
        if (told.outcome !== 'planned' || !this.plannedNoticeGoesAgain(told, progress))
          pieces.add(piece)
      }
    } catch {
      // Without the current audience, the ordinary reminders still apply.
    }
    return pieces
  }

  providerFailureForItsAsker(
    holder: string,
    asker: string,
  ): NonNullable<PieceRow['providerTurnFailure']> | null {
    return this.readQuestionFailure(holder, asker).questionFailure
  }

  readQuestionFailure(
    holder: string,
    asker: string,
  ): Pick<AgentStatusRead, 'questionFailure' | 'failureEvidence'> {
    try {
      const evidence: ProviderFailureEvidence = { checkedTurnEndings: 0 }
      const episode = this.deps.store.providerFailureEpisode(holder, undefined, evidence)
      if (episode === 'unknown') return { questionFailure: null, failureEvidence: evidence }
      if (episode === 'none') return { questionFailure: null }
      const audience = this.providerFailureRecipients(holder, episode)
      const recipient = audience.recipients.get(this.host.theOneInItsPlace(asker))
      if (!audience.complete || recipient === undefined || recipient.questions.size === 0)
        return { questionFailure: null }
      return { questionFailure: { turnOrdinal: episode.terminalOrdinal, ...episode.cause } }
    } catch {
      return { questionFailure: null }
    }
  }

  /**
   * A fresh Give records its conversation and this exact pair together before starting it.
   * A new brief in an existing conversation and a service assignment have other ledger shapes.
   */
  originalBriefForItsStart(holder: string):
    | (QueuedMessageEvent & {
        kind: 'work'
        piece: string
        messageId: string
        at: number
      })
    | null {
    const store = this.deps.store
    const giver = store.parentOf(holder)
    if (giver === null) return null
    const given = store.newestOfType?.(holder, 'work_given', 3, 1)
    if (
      given?.event.type !== 'work_given' ||
      given.event.givenBy !== giver ||
      given.event.messageId === undefined
    )
      return null
    const queued = store.newestOfType?.(holder, 'message_queued', given.ordinal, given.ordinal - 1)
    if (
      queued?.at !== given.at ||
      queued.event.type !== 'message_queued' ||
      queued.event.kind !== 'work' ||
      queued.event.forItsNextStart !== true ||
      queued.event.rebrief === true ||
      queued.event.piece !== given.event.piece ||
      queued.event.messageId !== given.event.messageId ||
      queued.event.label !== given.event.label ||
      (given.ordinal === 2 && store.newestOfType?.(holder, 'titled', 1) == null)
    )
      return null
    return {
      ...queued.event,
      piece: given.event.piece,
      kind: 'work',
      messageId: given.event.messageId,
      at: queued.at,
    }
  }

  reconcileFirstBriefNotices(
    rows: readonly (ReconciliationPiece & { readonly validWait: boolean })[],
  ): ReadonlySet<string> {
    const abandonments = new Set<string>()
    const original = new Map<string, ReturnType<Reconciliation['originalBriefForItsStart']>>()
    const now = this.host.now()()
    for (const row of rows) {
      const abandoned =
        row.issue?.kind === 'notice-not-delivered' && row.issue.cause === 'message_never_sent'
      if (
        row.giver === null ||
        row.unhandedBrief === undefined ||
        row.disposition === 'ended' ||
        row.disposition === 'unknown' ||
        row.validWait ||
        row.stoppedByPerson === true ||
        (row.issue !== null && !abandoned)
      )
        continue
      const holder = row.holder
      try {
        let brief = original.get(holder)
        if (brief === undefined) {
          brief = this.originalBriefForItsStart(holder)
          original.set(holder, brief)
        }
        if (brief === null || brief.piece !== row.piece || brief.messageId !== row.unhandedBrief)
          continue
        const fromEarlierRun = brief.at < this.host.upSince()
        const slot = this.host.slots().get(holder)
        const session = slot?.session
        const stillStarting = slot !== undefined && slot.session === null && !onItsWayOut(slot)
        const confirmingBrief =
          session != null &&
          (session.handingOver.some((queued) => queued.id === brief.messageId) ||
            (session.flushing !== null &&
              session.handle.status() === 'idle' &&
              session.mailbox[0]?.id === brief.messageId))
        if (!fromEarlierRun && !stillStarting && !confirmingBrief) continue
        if (
          this.deps.store.whatBecameOfAMessage(holder, brief.messageId, fromEarlierRun) !==
          'waiting'
        )
          continue
        // Do not feed a first brief abandoned on restart into the ordinary stall reminder,
        // which wakes the holder. Only the giver needs to hear about this uncertain handoff.
        if (fromEarlierRun && abandoned) abandonments.add(brief.piece)
        if (now - brief.at < FIRST_BRIEF_OBSERVATION_MS || !this.host.reconciliationMayWake(holder))
          continue
        if (session != null && !confirmingBrief) continue
        const recorded = this.deps.store.recordedOne(holder)
        if (
          recorded === null ||
          this.host.theResetItWaitsFor(recorded.provider, this.host.limitAccountOf(holder, now)) !==
            null
        )
          continue
        this.host.tellGiverOfItsUnstartedBrief(
          holder,
          brief,
          brief.messageId,
          fromEarlierRun ? 'restart-unconfirmed' : 'start-unconfirmed',
        )
      } catch (error) {
        console.warn(
          `runtime host could not check the first brief in ${holder}: ${errorMessage(error)}`,
        )
      }
    }
    return abandonments
  }

  reconcileProviderFailureNotices(holders: ReadonlySet<string>): void {
    for (const holder of holders) {
      try {
        const episode = this.deps.store.providerFailureEpisode(holder)
        if (typeof episode === 'string') continue
        const audience = this.providerFailureRecipients(holder, episode)
        if (!audience.complete || audience.recipients.size === 0) continue
        const receipts = this.deps.store.reconciliationReceiptsForOwner(holder)
        for (const target of audience.recipients.keys()) {
          const prior = this.providerFailureReceipt(receipts, target, episode)
          if (prior !== undefined) {
            if (prior.outcome !== 'planned') continue
            const progress = this.deps.store.providerFailureNoticeProgress(target, prior.messageId)
            if (progress === 'running' || progress === 'turn-ended') {
              this.keepReconciliation(holder, { ...prior, outcome: 'delivered' })
              continue
            }
            if (!this.plannedNoticeGoesAgain(prior, progress)) continue
          }
          if (!this.host.reconciliationMayWake(target)) continue
          void this.host
            .afterWhatArrivedFirst(target, () =>
              this.deliverProviderFailureNotice(holder, target, episode),
            )
            .catch((error) =>
              console.warn(
                `runtime host could not tell ${target} about a failed turn: ${errorMessage(error)}`,
              ),
            )
        }
      } catch (error) {
        console.warn(`runtime host could not read ${holder}'s failed turn: ${errorMessage(error)}`)
      }
    }
  }

  async deliverProviderFailureNotice(
    holder: string,
    target: string,
    expected: RecordedProviderFailure,
  ): Promise<void> {
    if (!this.host.reconciliationMayWake(target) || this.host.theOneInItsPlace(target) !== target)
      return
    const refused = this.host.reconciliationNotices().refusedTurnForNotice(holder, expected)
    if (refused === null) return
    const { episode } = refused
    const audience = this.providerFailureRecipients(holder, episode, refused.newest)
    const recipient = audience.recipients.get(target)
    if (!audience.complete || recipient === undefined) return
    const receipts = this.deps.store.reconciliationReceiptsForOwner(holder)
    const prior = this.providerFailureReceipt(receipts, target, episode)
    if (
      prior !== undefined &&
      (prior.outcome !== 'planned' ||
        !this.plannedNoticeGoesAgain(
          prior,
          this.deps.store.providerFailureNoticeProgress(target, prior.messageId),
        ))
    )
      return

    const { address, title } = this.host.questionConversation(holder)
    const pieces = [...recipient.pieces.values()].join(', ')
    const questions = [...recipient.questions].join(', ')
    const sent = recipient.sent.join(', ')
    const text =
      providerFailureDiagnosis(
        `Conversation ${address} · ${title}`,
        episode.cause.message,
        true,
        episode.cause.because,
        episode.cause.limit,
        episode.cause.nextStep,
      ) +
      (pieces === '' ? '' : `\n\nAffected tasks: ${pieces}.`) +
      (questions === '' ? '' : `\n\nUnanswered questions: ${questions}.`) +
      (sent === '' ? '' : `\n\nWhat you sent that it refused: ${sent}.`)
    const prepared = await this.host.prepareTextForSend(holder, 'provider failure notice', text)
    if (!prepared.ok) return
    const notice: ProviderFailureReconciliationEvent = prior ?? {
      type: 'work_reconciliation',
      incident: randomUUID(),
      kind: 'provider-turn-failed',
      episode: { generation: episode.generation, terminalOrdinal: episode.terminalOrdinal },
      since: this.host.now()(),
      step: 'giver',
      outcome: 'planned',
      target,
      messageId: randomUUID(),
    }
    if (!this.keepReconciliation(holder, notice)) return
    const where = await new Promise<WhereHeldWordsWait>((resolve) =>
      this.host.holdUntilItStarts(
        target,
        prepared.text,
        { appNotice: 'a-provider-turn-failed', providerFailureHolder: holder },
        'notice',
        resolve,
        notice.messageId,
      ),
    )
    if (where === 'its-ledger')
      await this.host.wakeReconciliationRecipient(target, () =>
        this.providerFailureNoticeStillGoes(target, notice.messageId, holder),
      )
  }

  dropObsoleteReconciliationNotices(session: HostedSession): void {
    for (const queued of [...session.mailbox]) {
      if (
        queued.authorship.appNotice === 'a-provider-turn-failed' ||
        queued.authorship.appNotice === 'a-given-brief-could-not-start'
      ) {
        const gone = this.host.whyItNoLongerGoes(session.id, queued)
        if (gone?.reason === 'retracted')
          this.host.takeQueuedBack(session, queued, { reason: gone.reason, detail: gone.detail })
        continue
      }
      if (queued.authorship.appNotice !== 'a-work-wait-needs-attention') continue
      if (!this.reconciliationNoticeStillGoes(session.id, queued.id, queued.about))
        this.host.takeQueuedBack(session, queued, {
          reason: 'retracted',
          detail:
            this.host.whyItNoLongerGoes(session.id, queued)?.detail ??
            NOTICE_MEANS['a-work-wait-needs-attention'],
        })
    }
  }

  reconcileWork(holders?: ReadonlySet<string>): void {
    if (this.host.launches().closed) return
    void this.host
      .workReconciler()
      ?.run(holders)
      .catch((error) =>
        console.warn(`runtime host could not reconcile work: ${errorMessage(error)}`),
      )
  }

  /** Recovery reads the wake's own receipt and the work its cut turn actually drove. */
  recoveryForPiece(
    work: WorkRow,
    driven: Map<string, readonly string[]>,
    logins: Map<string, WorkRecoveryEvent | null>,
  ): Pick<WorkIncident, 'kind' | 'since' | 'recovery'> | null {
    const piecesOn = (turn: string) => {
      const key = `${work.owner}:${turn}`
      let pieces = driven.get(key)
      if (pieces === undefined) {
        pieces = this.deps.store.reconciliationDrivenByTurn(work.owner, turn)
        driven.set(key, pieces)
      }
      return pieces
    }
    const cut = this.host.unsentCutOf(work.owner)
    if (
      cut !== undefined &&
      this.deps.store.theNewestTurn(work.owner) === cut.turn &&
      piecesOn(cut.turn).includes(work.piece)
    ) {
      // A person's stop is theirs, not a recovery the app declined: work a person gave shows as
      // stopped, and work an agent gave is among the stops. The app ends a cut as stopped by itself
      // too, when it lets held words go, and somebody has to see that.
      if (
        typeof cut.state === 'object' &&
        cut.state.ended === 'stopped' &&
        noWordsSinceAPersonsStop(this.deps.store, work.owner)
      )
        return work.givenBy === null ? { kind: 'stopped', since: cut.at } : null
      const failed =
        typeof cut.state === 'object' &&
        ['start-failed', 'start-uncertain', 'never-queued', 'handover-uncertain'].includes(
          cut.state.ended,
        )
      return {
        since: cut.cutAt,
        kind:
          typeof cut.state === 'string'
            ? 'recovery-pending'
            : failed
              ? 'recovery-failed'
              : 'recovery-declined',
        recovery: {
          because:
            cut.kind === 'limit'
              ? 'usage-limit'
              : cut.kind === 'program'
                ? 'program'
                : 'app-restart',
          resumesAt:
            cut.kind !== 'limit'
              ? null
              : cut.state === 'pending'
                ? this.host.theResetALimitsCutWaitsFor(cut.provider, cut) || null
                : (cut.resetsAt ?? null),
        },
      }
    }
    if (!logins.has(work.owner))
      logins.set(work.owner, this.deps.store.reconciliationRecovery(work.owner))
    const login = logins.get(work.owner) ?? null
    if (
      login === null ||
      login.phase === 'sent' ||
      !login.pieces.includes(work.piece) ||
      this.deps.store.theNewestTurn(work.owner) !== login.turn ||
      this.host.goesOnAfterResume(work.owner) ||
      noWordsSinceAPersonsStop(this.deps.store, work.owner) ||
      this.aReplyWaits(work.owner, login.turn)
    )
      return null
    const pending =
      this.host.aReopenIsBeingDecidedFor().has(work.owner) ||
      this.host.reopeningForWhatWaited().has(work.owner)
    return {
      since: login.since,
      kind: pending
        ? 'recovery-pending'
        : login.phase === 'declined'
          ? 'recovery-declined'
          : 'recovery-failed',
      recovery: { because: 'sign-in', resumesAt: null },
    }
  }

  /** Whether a person has written there since `turn` ended, in words that will still go in. */
  private aReplyWaits(owner: string, turn: string): boolean {
    const refused = this.host.slots().get(owner)?.session?.refusedUnsent
    const words = this.deps.store
      .messagesWaitingIn(owner)
      .filter((one) => aPersonsOwnWords(one.authorship) && refused?.has(one.messageId) !== true)
    if (words.length === 0) return false
    const ended = this.deps.store.reconciliationCut(owner, turn)
    return typeof ended === 'number' && words.some((one) => one.ordinal > ended)
  }

  reconciliationReceiptsFor(
    pieces: readonly ReconciliationPiece[],
  ): ReadonlyMap<string, readonly ReconciliationReceipt[]> {
    const rows = new Map<string, readonly ReconciliationReceipt[]>()
    for (const piece of pieces) {
      try {
        rows.set(piece.piece, this.deps.store.reconciliationReceipts(piece.holder, piece.piece))
      } catch {
        /* An unread receipt supplies no authority to advance its ladder. */
      }
    }
    return rows
  }
}
