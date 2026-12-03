import type { WorkReads } from '../work-reads'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { LaunchRegistry } from '../launch-registry'
import type { SessionSlot } from './session-slot'
import type { SessionSettingRows } from '../../database/session-settings'
import type { ResumableSession, SessionStore } from '../../db/session-store'
import type { RuntimeChangeMessage, RunningState } from '../../../shared/runtime-ipc'
import type { LastReported } from '../../../shared/who-called-whom'
import type { ArchivedConversations } from '../../archived-file'
import type { InstructionAskWaiting } from '../../../shared/own-instructions'
import type { RowsUnread } from '../../db/rows-unread'
import type { ItsLedger, WorkOutOf, StateLedger } from '../work-records'
import type { StateWork } from '../../database/window-work-reading'
import type {
  WhatAConversationIsWaitingOn,
  ConversationWaiting,
} from '../../../shared/task-contracts'
import type { CardReads } from './answer-reads'
import type { WindowReadQuery, WindowReadResult } from '../../database/window-read-protocol'

/** The live RuntimeHost state and operations the workspace and forest reads use. */
export interface WorkspaceReadsHost {
  workReads(): Pick<WorkReads, 'whoCalledWhom'>
  deps(): Pick<RuntimeHostDeps, 'store' | 'nativeTranscriptPath'>
  launches(): Pick<LaunchRegistry, 'closed'>
  slots(): ReadonlyMap<string, SessionSlot>
  settingRows(): SessionSettingRows
  providerHomeFor(
    session: Pick<ResumableSession, 'sessionId' | 'adoptedAt' | 'profileId' | 'provider'>,
  ): string
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  contextAsLastRead(): Map<
    string,
    { readonly through: number; readonly context: LastReported['context'] }
  >
  archived(): Pick<ArchivedConversations, 'has' | 'ids'>
  forAPerson<T>(name: string, compose: () => T, complete?: (value: T) => boolean): T
  instructionAsksNow(): readonly InstructionAskWaiting[]
  mcpServerRequestsNow(): ReturnType<SessionStore['mcpServerRequestsWaiting']>
  startsInFlight(): ReadonlyMap<string, Promise<string>>
  arrivals(): ReadonlyMap<string, Promise<void>>
  whatToCallTheConversation(conversation: string): string
  runningStateOf(sessionId: string): RunningState
  atTheListing<T>(name: string, compose: () => T, complete?: (value: T) => boolean): T
  oneLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => ItsLedger
  oneWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf
  oneWaitReadPerAnswer(
    unread?: RowsUnread,
    ledger?: (id: string) => StateLedger,
    workOut?: WorkOutOf<StateWork>,
  ): (id: string) => WhatAConversationIsWaitingOn
  cardReads(): CardReads
  whatItIsOwed(
    sessionId: string,
    reads: CardReads,
    unread: RowsUnread,
    ledger: ItsLedger,
    workOut: WorkOutOf,
    waiting: (id: string) => WhatAConversationIsWaitingOn,
  ): Pick<
    ConversationWaiting,
    | 'needsYou'
    | 'waitingOnTheAnswerOf'
    | 'waitingOnTheAnswerSince'
    | 'waitingOnTheWorkOf'
    | 'waitingOnTheWorkSince'
    | 'stoppedWork'
  >
  replacedBy(): ReadonlyMap<string, string>
  theOneInItsPlace(sessionId: string): string
  now(): number
  forestRead<T>(
    query: WindowReadQuery,
    compose: (result: WindowReadResult) => T,
    here: () => T,
  ): Promise<T>
}
