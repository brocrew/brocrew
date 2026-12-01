import type { AgentCard } from '../agent-directory'
import type { Provider } from '@brobot2/shared'
import type { SessionSlot } from './session-slot'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { WorkRow, NewSessionRecord, ResourceRow } from '../../db/session-store'
import type {
  PieceRow,
  WorkTakenBackEvent,
  WorkClosedEvent,
  PieceAConversationGave,
  WorkSentEvent,
} from '../../../shared/task-contracts'
import type { OfferedFile, ResourceRefusal } from '../../resources/resources'
import type { WorkRecords } from '../../database/work-records'
import type { HostedSession, TheTurnOnAPiece } from './hosted-session'
import type {
  RuntimeEventMessage,
  RuntimeChangeMessage,
  QueueOutcome,
} from '../../../shared/runtime-ipc'
import type { Caller, RuntimeEventSink } from '../conversation-caller'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { MailboxKind, QueuedMessageEvent } from '../../../shared/conversation-events'
import type {
  FactsAQueueCarries,
  ThePieceWrittenDown,
  Told,
  NewBriefDelivery,
} from '../message-records'
import type { ModelAndEffort } from '../../../shared/model-choice-contracts'
import type { QueuedMessage } from '../queued-message'
import type { WakeUp } from './wakes-and-restarts'
import type { EndedPieceDetail } from '../work-records'
import type { TheHeldMessagesCarrying, IntoItsLedger } from './deliveries'
import type { ToolRefusal } from '../agent-tools'
import type { PassedUpCopies } from './server-requests'
import type { TheCopiesRefusal } from './host-command-contracts'
import type { UnreadQuestion } from '../../../shared/questions'
import type { ResourceRole } from '../../../shared/documents'
import type { SendOverflow } from '../send-overflow'
import type { QuestionEndedWithItsPieceEvent } from '../../../shared/question-contracts'
import type { WhatMadeItFalse } from '../reply-rails'
import type { GivenFolder } from '../../../shared/work-folders'
import type { ActedBy } from '../../../shared/who-did-it'
import type { AppNotice } from '../../../shared/app-notice'

/** The live RuntimeHost state and operations the given-work doors use. */
export interface GivenWorkHost {
  whatACardSaysItRunsOn(conversation: string): AgentCard['runsOn']
  theProviderOfConversation(conversation: string): Provider | null
  slots(): ReadonlyMap<string, SessionSlot>
  deps(): Pick<RuntimeHostDeps, 'store' | 'resourcesRoot'>
  startupRepairs(): ReadonlySet<string>
  pieceNamed(spelled: string): WorkRow | null
  itIsAService(conversation: string): boolean
  queuedAtAService(piece: PieceRow): boolean
  theParentInItsPlace(sessionId: string): string | null
  keptFor(
    conversation: string,
    spelled: readonly string[],
  ):
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal }
  now(): number
  workRecords(): WorkRecords
  emitOurs(session: HostedSession, message: RuntimeEventMessage): void
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  queueMessage(
    sessionId: string,
    text: string,
    by: Caller,
    attachments: readonly HandedPath[],
    kind: MailboxKind,
    facts: FactsAQueueCarries,
  ): Promise<QueueOutcome>
  theOneInItsPlace(sessionId: string): string
  whatToCallTheConversation(conversation: string): string
  aServiceMayTakeItsNext(conversation: string): void
  itStoppedUnder(session: HostedSession): boolean
  recordTheGive(
    target: HostedSession | string,
    piece: ThePieceWrittenDown,
    messageId: string | null,
    pairAsked?: ModelAndEffort | null,
    opening?: {
      readonly conversation?: NewSessionRecord
      readonly queued: QueuedMessageEvent
      readonly mailboxEntry?: QueuedMessage
    },
  ): void
  ensureRunning(sessionId: string, window: RuntimeEventSink | null): Promise<string>
  afterWhatArrivedFirst<T>(sessionId: string, deliver: () => Promise<T>): Promise<T>
  settleBeforeUse(owner: string): Promise<void>
  runsNow(sessionId: string): boolean
  takesADeliveryNow(sessionId: string): boolean
  profileOf(conversation: string): string | null
  replacedBy(): ReadonlyMap<string, string>
  itsGiveStillWaits(piece: PieceRow): boolean
  itWaitsQueuedThere(row: WorkRow): boolean
  theIdsItStandsFor(sessionId: string): readonly string[]
  wakeUps(): ReadonlyMap<string, Pick<WakeUp, 'level'>>
  untilTheCopiesCanBeEnded(row: WorkRow | null): Promise<void> | null
  theNamedChildPiece(piece: string): WorkRow | null
  howThePieceEnded(
    piece: PieceRow,
    caller: string | null,
    yoursToRetitle: boolean,
  ): EndedPieceDetail
  whereTheQueuedPieceStands(piece: PieceRow):
    | { readonly ok: true; readonly held: TheHeldMessagesCarrying }
    | {
        readonly ok: false
        readonly because: Extract<
          ToolRefusal,
          'that-conversation-has-not-started' | 'that-work-is-being-sent'
        >
      }
  whereItsHolderStands(
    piece: PieceRow,
    by: Caller,
  ):
    | { readonly ok: true; readonly held: TheHeldMessagesCarrying }
    | {
        readonly ok: false
        readonly because:
          | 'out-of-its-reach'
          | Extract<ToolRefusal, 'that-conversation-has-not-started' | 'that-work-is-being-sent'>
      }
  theTurnOnThePieceItIsOn(piece: PieceRow, session: HostedSession | null): TheTurnOnAPiece | null
  theCopiesToEnd(
    owner: string,
    piece: string,
  ):
    | { readonly ok: true; readonly copies: PassedUpCopies }
    | {
        readonly ok: false
        readonly because: TheCopiesRefusal
        readonly detail?: { readonly unreadQuestion: UnreadQuestion }
      }
  headOf(text: string, limit: number): number
  writeIntoItsLedger(sessionId: string, row: IntoItsLedger, landed?: () => void): void
  keptForAPiece(
    piece: string,
    role: ResourceRole,
    files: readonly (OfferedFile & { readonly title: string })[],
    addedBy: string,
    at: number,
    overflows: readonly ({ overflow: SendOverflow; role: ResourceRole } | null)[],
  ): Promise<{
    rows: readonly ResourceRow[]
    overflowRow: ResourceRow | null
    doneOverflowRow: ResourceRow | null
    closeOverflowRow: ResourceRow | null
  }>
  endThePiece(
    owner: string,
    row: WorkTakenBackEvent | WorkClosedEvent,
    ending: QuestionEndedWithItsPieceEvent['ending'],
    copies: PassedUpCopies,
  ): void
  takeBackTheHeldMessages(piece: PieceRow, held: TheHeldMessagesCarrying): boolean
  takeBackWhatALaterFactMadeFalse(piece: PieceAConversationGave, fact: WhatMadeItFalse): void
  reconcileWork(holders?: ReadonlySet<string>): void
  publishStateIfChanged(session: HostedSession): void
  noteWhatItGave(
    giver: string,
    sent: Omit<WorkSentEvent, 'type' | 'givenFolder'> & {
      readonly givenFolder?: GivenFolder | null
    },
  ): void
  tellItsOwnerItsNewBrief(
    piece: PieceAConversationGave,
    brief: string,
    by: Caller,
    withItsGive: boolean,
  ): Promise<Told<NewBriefDelivery>>
  tellItsOwnerItWasClosed(
    piece: PieceRow,
    endedBy: string | null,
    actor?: ActedBy,
    reason?: string,
  ): Promise<Told>
  tellItsGiverThePieceEnded(
    piece: PieceRow,
    act: 'took back' | 'closed',
    endedBy: string | null,
    actor: ActedBy,
    reason?: string,
  ): Promise<void>
  tellItsOwnerOfItsInputs(
    piece: Pick<PieceRow, 'piece' | 'label' | 'owner'> & { readonly title: string | null },
    giver: string,
    inputs: readonly { readonly resource: string; readonly name: string }[],
  ): Promise<Told>
  overflowsKept(kept: readonly (readonly [SendOverflow | null, ResourceRow | null])[]): {
    readonly overflow?: readonly SendOverflow[]
  }
  itsNoticeAsksItsTurnToStop(
    piece: PieceRow,
    notice: AppNotice,
    by: Caller,
    itsTurn: TheTurnOnAPiece,
  ): boolean
}
