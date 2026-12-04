import type { GiveWork } from '../give-work'
import type { HeldPiece } from '../spawn-rails'
import type {
  PieceRow,
  WhatAConversationIsWaitingOn,
  StateWork,
} from '../../../shared/task-contracts'
import type { KeptFiles } from '../kept-files'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { SessionSlot } from './session-slot'
import type { ModelCatalogues } from '../../connections/catalogues'
import type { AgentCreationBook } from '../../database/agents'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { StateLedger, WorkOutOf } from '../work-records'
import type { HostedSession } from './hosted-session'
import type { QuestionDelivery } from './question-delivery'

/** The live RuntimeHost state and operations the give-work doors use. */
export interface GiveWorkDoorsHost {
  giveWorkRunner(): GiveWork
  heldBy(conversation: string): readonly HeldPiece[]
  thePieceItIsOn(service: string): PieceRow | null
  filesForKeeping(
    conversation: string,
    spelled: readonly string[],
  ): ReturnType<KeptFiles['filesForKeeping']>
  keepFilesForSend: QuestionDelivery['keepFilesForSend']
  writeTheRecord<T>(sessionId: string, table: string, write: () => Promise<T>): Promise<T>
  recordMadeFiles: QuestionDelivery['recordMadeFiles']
  now(): number
  deps(): Pick<RuntimeHostDeps, 'store' | 'resourcesRoot'>
  keptFiles(): KeptFiles
  theServiceOf(
    conversation: string,
    rootlessReading?: () => boolean | undefined,
  ): string | 'unknown' | null
  heldBehindATurn(messageId: string): boolean
  slots(): ReadonlyMap<string, SessionSlot>
  modelCatalogues(): ModelCatalogues
  creationBook(): AgentCreationBook
  theIdsItStandsFor(sessionId: string): readonly string[]
  oneWaitReadPerAnswer(
    unread?: RowsUnread,
    ledger?: (id: string) => StateLedger,
    workOut?: WorkOutOf<StateWork>,
  ): (id: string) => WhatAConversationIsWaitingOn
  record(session: HostedSession, write: () => void, table?: string): void
}
