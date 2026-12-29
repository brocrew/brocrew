import { errorMessage } from '@brobot2/runtime/wire-values'
import type { RuntimeChangeMessage, RuntimeEventMessage } from '../../../shared/runtime-ipc'
import type {
  PieceAConversationGave,
  TaskOutcome,
  WaitOn,
  WorkRepliedEvent,
} from '../../../shared/task-contracts'
import { givenByAConversation } from '../../../shared/tasks'
import type { SendReceipt, SendRecipientState } from '../../../shared/tool-outcome'
import type { WorkReplies } from '../../database/index'
import type { ResourceRow, WorkRow } from '../../db/session-store'
import { returnedDocumentIndex } from '../../resources/returned-document-index'
import { THE_APP_ITSELF, sessionSpeakingAs, type Caller } from '../conversation-caller'
import type { RuntimeHostDeps } from '../host-dependencies'
import { anOverflowToKeep, madeFilesToKeep } from '../kept-files'
import type { QueuedMessage } from '../queued-message'
import { theWorkReplyEvent } from '../reply-commit'
import {
  AN_AGENT_THIS_APP_CANNOT_NAME,
  REPLY_LANDED,
  admitReply,
  refuseReply,
  replyText,
  workAnswered,
  type ReplyOutcome,
} from '../reply-rails'
import { keepSendOverflow } from '../send-overflow'
import type { SendFacts, sendReceipt } from '../send-receipt'
import type { ActionsAndTakeBacks } from './actions-and-take-backs'
import type { CallerGates } from './caller-gates'
import type { GivenWork } from './given-work'
import type { HostedSession } from './hosted-session'
import {
  type WhereAReplyWent,
  AStartAfterItsWordsWereKept,
  whyItWasNotDelivered,
  ITS_RECORD_WOULD_NOT_TAKE_IT,
  type WhereHeldWordsWait,
} from './deliveries'
import type { FactsAQueueCarries } from '../message-records'
import { WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS } from './whose-words'
import type { ReplyUndeliveredEvent } from '../../../shared/conversation-events'
import type { LedgerWrites } from './ledger-writes'
import type { SendAndQueue } from './send-and-queue'
import type { PieceEndings } from './piece-endings'
import type { QuestionDelivery } from './question-delivery'
import type { Reconciliation } from './reconciliation'
import type { RegistrationAndLedger } from './registration-and-ledger'
import type { SessionSlot } from './session-slot'

type WorkReplyDeps = Pick<RuntimeHostDeps, 'store' | 'resourcesRoot'>

/** What WorkReply reaches in RuntimeHost, each read only when called. */
interface WorkReplyHost {
  slots(): ReadonlyMap<string, SessionSlot>
  startupRepairs(): ReadonlySet<string>
  heldAtAStop(): ReadonlyMap<string, readonly QueuedMessage[]>
  now(): number
  pieceNamed(spelled: string): WorkRow | null
  whatToCallTheConversation(conversation: string): string
  settlePieceBeforeUse: GivenWork['settlePieceBeforeUse']
  keptFor: QuestionDelivery['keptFor']
  publishOurs(session: HostedSession, event: ReplyUndeliveredEvent): void
  queueMessage: SendAndQueue['queueMessage']
  sendFailedAfterRecording(error: unknown): Extract<SendRecipientState, { kind: 'cannot-run' }>
  theOneInItsPlace(sessionId: string): string
  holdUntilItStarts: LedgerWrites['holdUntilItStarts']
  requireToCommand: CallerGates['requireToCommand']
  takeLedgerOrdinal: RegistrationAndLedger['takeLedgerOrdinal']
  rememberLedgerOrdinal: RegistrationAndLedger['rememberLedgerOrdinal']
  recordWorkReply: WorkReplies['recordWorkReply']
  writeTheRecord: PieceEndings['writeTheRecord']
  showWhatIsDown: PieceEndings['showWhatIsDown']
  theHeldMessagesCarrying: PieceEndings['theHeldMessagesCarrying']
  takeBackTheHeldMessages: PieceEndings['takeBackTheHeldMessages']
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  takeBackWhatALaterFactMadeFalse: ActionsAndTakeBacks['takeBackWhatALaterFactMadeFalse']
  whyWhatIsHeldWaits(sessionId: string): string | null
  receiptForSend(facts: SendFacts): ReturnType<typeof sendReceipt>
  reconcileWork: Reconciliation['reconcileWork']
}

/**
 * A conversation's reply to the piece it was given: admitted, kept with its files, recorded, and
 * handed to the giver. While a reply is on its way, the giver's wait for it stays open.
 */
export class WorkReply {
  /** Replies being handed to their giver, by giver and piece. */
  private readonly repliesOnTheirWay = new Map<string, number>()

  constructor(
    private readonly readDeps: () => WorkReplyDeps,
    private readonly host: WorkReplyHost,
  ) {}

  private get deps(): WorkReplyDeps {
    return this.readDeps()
  }

  async replyToParent(
    input: {
      /** The piece, as the caller named it — a label or an id. */
      piece: string
      outcome: TaskOutcome
      summary: string
      savedMethod?: string
      /** Files handed in with the reply, as the caller spelled them — relative to its own folder. */
      resourcePaths: readonly string[]
      resultDocument?: string
      needsUserAction: boolean
    },
    by: Caller,
  ): Promise<ReplyOutcome> {
    const speaking = sessionSpeakingAs(by)
    if (speaking === null) {
      return { ok: false, refusal: refuseReply('no-piece-by-that-name', { piece: input.piece }) }
    }
    if (this.host.startupRepairs().size > 0) await this.host.settlePieceBeforeUse(input.piece)
    const row = this.host.pieceNamed(input.piece)
    const itsOwn = row !== null && row.owner === speaking
    const piece = itsOwn
      ? this.deps.store.piecesOwnedBy(speaking).find((one) => one.piece === row.piece)
      : undefined
    const refusal = admitReply(input.piece, piece, itsOwn && row.parent === null, (conversation) =>
      this.host.whatToCallTheConversation(conversation),
    )
    if (refusal !== null) return { ok: false, refusal }
    if (piece === undefined) throw new Error('a reply was admitted against no piece (393)')

    let resultIndex = -1
    if (input.resultDocument !== undefined) {
      resultIndex = returnedDocumentIndex(
        this.deps.store.recordedOne(speaking)?.cwd ?? null,
        input.resourcePaths,
        input.resultDocument,
      )
      if (resultIndex < 0)
        return {
          ok: false,
          refusal: refuseReply('result-document-not-returned', {
            path: input.resultDocument,
            resultDocumentProblem: 'not-listed',
          }),
        }
    }
    const kept = this.host.keptFor(speaking, input.resourcePaths, (files) => {
      if (resultIndex < 0) return null
      const form = files[resultIndex]?.form
      return form === 'markdown' || form === 'page'
        ? null
        : refuseReply('result-document-not-returned', {
            path: input.resultDocument,
            resultDocumentProblem: 'not-document',
          })
    })
    if (!kept.ok) return { ok: false, refusal: kept.refusal }
    if (resultIndex < 0) {
      const documents = kept.files.flatMap((file, index) =>
        file.form === 'markdown' || file.form === 'page' ? [index] : [],
      )
      if (documents.length === 1) resultIndex = documents[0]!
    }

    const summary = keepSendOverflow(this.deps.resourcesRoot?.(), 'summary', input.summary)
    if (!summary.ok) return { ok: false, refusal: summary.refusal }
    const overflow = summary.overflow
    const overflowIndex = kept.files.length

    const session = this.host.requireToCommand(speaking, THE_APP_ITSELF)
    const aNewBriefWaited = [
      ...session.mailbox,
      ...(this.host.heldAtAStop().get(session.id) ?? []),
    ].some((one) => one.piece === piece.piece && one.rebrief === true)
    const ordinal = this.host.takeLedgerOrdinal(session)
    const at = this.host.now()
    const reply: Omit<WorkRepliedEvent, 'resources' | 'resultDocument'> = {
      type: 'work_replied',
      piece: piece.piece,
      outcome: input.outcome,
      summary: summary.inline,
      ...(input.savedMethod === undefined ? {} : { savedMethod: input.savedMethod }),
      ...(input.needsUserAction ? { needsUserAction: true as const } : {}),
    }
    // The resource ids are minted now, so the reply's row names them before anything is written.
    const toKeep = madeFilesToKeep(piece.piece, kept.files, speaking)
    if (overflow !== null) toKeep.push(anOverflowToKeep(piece.piece, overflow, speaking))
    const resources: ResourceRow[] = toKeep.map((one) => ({ ...one, createdAt: at }))
    const entry = {
      sessionId: session.id,
      ordinal,
      at,
      event: theWorkReplyEvent(reply, toKeep, resultIndex, overflowIndex),
    }
    const onItsWay = givenByAConversation(piece)
      ? this.aReplyOnItsWay(piece.giver, piece.piece)
      : null
    try {
      await this.host.writeTheRecord(session.id, 'events,work_resource', async () => {
        await this.host.recordWorkReply({
          at,
          resources: toKeep,
          rows: [{ ...entry, ordinal }],
          // As it commits: the reply is shown.
          onAppended: () => {
            this.host.rememberLedgerOrdinal(session, ordinal)
            this.host.showWhatIsDown(entry, () => this.host.emitOurs(session, entry))
          },
        })
      })
    } catch (error) {
      onItsWay?.()
      throw error
    }
    const held = this.host.theHeldMessagesCarrying(piece, this.host.slots().get(speaking))
    this.host.takeBackTheHeldMessages(piece, held)
    const replied = entry.event
    const overflowResource = resources[overflowIndex]
    const hasOverflow =
      overflow === null || overflowResource === undefined
        ? {}
        : {
            overflow: {
              ...overflow,
              file: { ...overflow.file, resource: overflowResource.resource },
            },
          }
    this.host.theWorldMoved('work')
    if (!givenByAConversation(piece)) {
      return {
        ok: true,
        piece: piece.piece,
        label: piece.label,
        resources: resources.map((one) => one.resource),
        ...hasOverflow,
        ...(replied.resultDocument === undefined ? {} : { resultDocument: replied.resultDocument }),
        delivered: null,
      }
    }
    const delivery = await this.whileTheReplyIsOnItsWay(onItsWay!, () =>
      this.deliverReply(
        piece,
        { ...input, summary: replied.summary },
        resources,
        session,
        aNewBriefWaited,
      ),
    )
    const { to, delivered, why } = delivery
    if (REPLY_LANDED[delivered]) this.host.takeBackWhatALaterFactMadeFalse(piece, 'answered')
    let giver: string
    try {
      giver = this.host.whatToCallTheConversation(to)
    } catch (error) {
      console.warn(
        `runtime host could not name ${to} for the reply to ${piece.label}: ${errorMessage(error)}`,
      )
      giver = AN_AGENT_THIS_APP_CANNOT_NAME
    }
    let receipt: SendReceipt | undefined
    let waits: string | null = null
    try {
      if (delivered === 'held') waits = this.host.whyWhatIsHeldWaits(to)
    } catch (error) {
      console.warn(
        `runtime host could not read the reply wait for ${piece.label}: ${errorMessage(error)}`,
      )
    }
    try {
      let state: SendRecipientState | undefined
      if (delivered === 'sent') {
        state = { kind: 'started' }
      } else if (delivered === 'held') {
        const queueId = delivery.queueId
        if (queueId !== undefined) {
          const behind = this.deps.store
            .messagesWaitingIn(to)
            .findIndex((one) => one.messageId === queueId)
          if (behind >= 0) state = { kind: 'queued', behind }
        }
      } else {
        state = delivery.state
      }
      if (state !== undefined) {
        receipt = this.host.receiptForSend({
          recorded: { kind: 'reply', id: piece.piece, taskLabel: piece.label },
          to,
          state,
          attachments: resources.map(({ resource, name }) => ({
            resource,
            name,
            ...(resource === overflowResource?.resource ? { overflowField: 'summary' } : {}),
          })),
        }).receipt
      }
    } catch (error) {
      console.warn(
        `runtime host could not read the reply receipt for ${piece.label}: ${errorMessage(error)}`,
      )
    }
    return {
      ok: true,
      piece: piece.piece,
      label: piece.label,
      resources: resources.map((one) => one.resource),
      ...hasOverflow,
      ...(replied.resultDocument === undefined ? {} : { resultDocument: replied.resultDocument }),
      giver,
      tookItsPlace: to !== piece.giver,
      ...(receipt === undefined ? {} : { receipt }),
      ...(why !== null
        ? { delivered, why }
        : delivered === 'held' && waits !== null
          ? { delivered, why: waits }
          : { delivered }),
    }
  }

  private async whileTheReplyIsOnItsWay<T>(
    onItsWay: () => void,
    deliver: () => Promise<T>,
  ): Promise<T> {
    try {
      return await deliver()
    } finally {
      onItsWay()
    }
  }

  private aReplyOnItsWay(giver: string, piece: string): () => void {
    const key = `${giver}\n${piece}`
    this.repliesOnTheirWay.set(key, (this.repliesOnTheirWay.get(key) ?? 0) + 1)
    let settled = false
    return () => {
      if (settled) return
      settled = true
      const left = (this.repliesOnTheirWay.get(key) ?? 1) - 1
      if (left > 0) this.repliesOnTheirWay.set(key, left)
      else this.repliesOnTheirWay.delete(key)
      this.host.reconcileWork(new Set([giver]))
    }
  }

  theReplyIsOnItsWay(owner: string, on: WaitOn): boolean {
    return (
      on.kind === 'agent' && 'piece' in on && this.repliesOnTheirWay.has(`${owner}\n${on.piece}`)
    )
  }

  private async deliverReply(
    piece: PieceAConversationGave,
    input: { outcome: TaskOutcome; summary: string; needsUserAction: boolean },
    resources: readonly ResourceRow[],
    replier: HostedSession,
    aNewBriefWaited: boolean,
  ): Promise<WhereAReplyWent> {
    const attempt = await this.deliverReplyTo(piece, input, resources, aNewBriefWaited)
    if (!REPLY_LANDED[attempt.delivered]) {
      this.host.publishOurs(replier, {
        type: 'reply_undelivered',
        piece: piece.piece,
        parent: piece.giver,
        because: attempt.delivered,
        ...(attempt.why === null ? {} : { detail: attempt.why }),
      })
    }
    return attempt
  }

  private async deliverReplyTo(
    piece: PieceAConversationGave,
    input: { outcome: TaskOutcome; summary: string; needsUserAction: boolean },
    resources: readonly ResourceRow[],
    aNewBriefWaited: boolean,
  ): Promise<WhereAReplyWent> {
    let words: { readonly text: string; readonly facts: FactsAQueueCarries } | null = null
    let to = piece.giver
    try {
      const { text, agents } = replyText(
        piece,
        this.host.whatToCallTheConversation(piece.owner),
        input,
        resources,
        aNewBriefWaited,
      )
      words = {
        text,
        facts: {
          agentsWords: agents,
          report: workAnswered(
            piece,
            input,
            resources.map((one) => one.resource),
          ),
          carriedFor: piece.owner,
        },
      }
      const outcome = await this.host.queueMessage(
        piece.giver,
        words.text,
        THE_APP_ITSELF,
        [],
        'work',
        words.facts,
        WHAT_A_MESSAGE_NOBODY_DECLARED_SAYS,
        (recipient) => {
          to = recipient
        },
      )
      return outcome.outcome === 'sent'
        ? { to, delivered: 'sent', why: null }
        : { to, delivered: 'held', why: null, queueId: outcome.messageId }
    } catch (thrown) {
      const error = thrown instanceof AStartAfterItsWordsWereKept ? thrown.failed : thrown
      console.warn(
        `runtime host could not deliver the reply to ${piece.label}: ${errorMessage(error)}`,
      )
      const state = this.host.sendFailedAfterRecording(error)
      const why = whyItWasNotDelivered(error)
      if (thrown instanceof AStartAfterItsWordsWereKept)
        return { to: thrown.to, delivered: 'kept', why, state }
      if (words === null) return { to, delivered: 'not-delivered', why, state }
      to = this.host.theOneInItsPlace(piece.giver)
      const kept = await this.keptForItsNextStart(to, words.text, words.facts)
      if (kept.where === 'its-mailbox')
        return {
          to,
          delivered: 'held',
          why: null,
          ...(kept.queueId === undefined ? {} : { queueId: kept.queueId }),
        }
      if (kept.where === 'its-ledger') return { to, delivered: 'kept', why, state }
      return { to, delivered: 'not-delivered', why: ITS_RECORD_WOULD_NOT_TAKE_IT, state }
    }
  }

  private keptForItsNextStart(
    giver: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<{ readonly where: WhereHeldWordsWait; readonly queueId?: string }> {
    return new Promise((resolve) => {
      try {
        this.host.holdUntilItStarts(giver, text, facts, 'work', (where, queueId) =>
          resolve({ where, ...(queueId === undefined ? {} : { queueId }) }),
        )
      } catch (error) {
        console.warn(`runtime host could not hold the reply for ${giver}: ${errorMessage(error)}`)
        resolve({ where: 'nowhere' })
      }
    })
  }
}
