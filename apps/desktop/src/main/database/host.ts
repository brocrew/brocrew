import type { LedgerCardReading } from './ledger-cards'
import type { LedgerWorkerReading } from './ledger-workers'
import type { LedgerScheduleReading } from './ledger-schedule'
import type { WorkspaceLifecycle } from './lifecycle'
import type { AgentNotes } from './agents'
import type { SessionModels } from './session-models'
import type { SessionAdoption } from './session-adoption'
import type { WorkspaceFactsReader } from './contracts'
import type { AgentKnowledge } from './knowledge'
import type {
  LedgerAttachments,
  LedgerDigest,
  LedgerHistoryPages,
  LedgerPages,
  SessionCatalogue,
} from './ledger'
import type { AgentMethods } from './methods'
import type { WorkCommands } from './work'
import type { WorkspaceBooks } from './workspace'

export interface HostDatabase {
  readonly lifecycle: WorkspaceLifecycle
  readonly workspace: WorkspaceBooks
  readonly work: WorkCommands
  readonly catalogue: SessionCatalogue
  readonly sessionModels: SessionModels
  readonly sessionAdoption: SessionAdoption
  readonly ledger: LedgerPages & LedgerScheduleReading & LedgerWorkerReading & LedgerCardReading
  readonly historyPages: LedgerHistoryPages
  readonly digest: LedgerDigest
  readonly attachments: LedgerAttachments
  readonly knowledge: AgentKnowledge
  readonly methods: AgentMethods
  readonly notes: AgentNotes
  readonly facts: WorkspaceFactsReader
}
