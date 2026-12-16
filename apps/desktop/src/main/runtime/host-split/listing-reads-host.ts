import type { CardReads } from './answer-reads'
import type { ConversationIdentity } from '../../../shared/conversation-title'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { StateLedger, WorkOutOf } from '../work-records'
import type { OwedBy } from './deliveries'
import type { WhatAConversationIsWaitingOn, StateWork } from '../../../shared/task-contracts'
import type { WindowRoutingReads } from '../../database/index'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { AgentState } from '../../../shared/agent-state-contracts'
import type { ResumableSessionInfo, UnresumableSessionInfo } from '../../../shared/runtime-ipc'
import type { SessionSlot } from './session-slot'
import type { ArchivedConversations } from '../../archived-file'
import type { WorkerBindingReading } from '../../../shared/worker-reading'
import type { ProviderLimitReads } from './provider-limits-and-person-reads'
import type { LibraryImport } from './library-import'
import type { LocationAccess } from './location-access'
import type { ConversationInspection } from './conversation-inspection'
import type { WorkCardReads } from './work-card-reads'

/** The live RuntimeHost state and operations the listing reads use. */
export interface ListingReadsHost {
  /** A listed conversation's address and saved title, as its own identity read answers. */
  listedIdentity(conversation: string): ConversationIdentity | null
  cardReads(): CardReads
  oneStateLedgerReadPerAnswer(unread?: RowsUnread): (id: string) => StateLedger
  oneOwedReadPerAnswer(ledgerOf: (id: string) => StateLedger): OwedBy
  oneStateWorkOutReadPerAnswer(unread?: RowsUnread): WorkOutOf<StateWork>
  oneWaitReadPerAnswer(
    unread?: RowsUnread,
    ledger?: (id: string) => StateLedger,
    workOut?: WorkOutOf<StateWork>,
  ): (id: string) => WhatAConversationIsWaitingOn
  windowRoutingReads(): WindowRoutingReads
  deps(): Pick<RuntimeHostDeps, 'store' | 'mainThreadWork'>
  /** How many conversations another took the place of. */
  replacedCount(): number
  stateSaid(): Pick<
    Map<string, { readonly key?: string; readonly state: AgentState | null }>,
    'delete'
  >
  stateOf: WorkCardReads['stateOf']
  whatTheListSaysOfItsWork(
    conversation: string,
    waiting: (id: string) => WhatAConversationIsWaitingOn,
  ): Pick<ResumableSessionInfo, 'named' | 'waitingOnPurpose' | 'namingTaskStatus'>
  slots(): ReadonlyMap<string, SessionSlot>
  theListing(): {
    readonly at: number
    readonly resumable: ResumableSessionInfo[]
    readonly unresumable: UnresumableSessionInfo[]
    readonly complete: boolean
  }
  archived(): ArchivedConversations
  workerFields(conversation: string): { readonly worker?: WorkerBindingReading }
  providerBlockDisclosure(
    ...args: Parameters<ProviderLimitReads['providerBlockDisclosure']>
  ): ReturnType<ProviderLimitReads['providerBlockDisclosure']>
  libraryImport(): LibraryImport
  locationAccess(): LocationAccess
  conversationInspection(): ConversationInspection
}
