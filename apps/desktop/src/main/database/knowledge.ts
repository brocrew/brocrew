import type {
  MemoryAmendment,
  MemoryAmendmentWrite,
  MemoryObservation,
} from '../../shared/agent-memory'
import type {
  InstructionUnread,
  OwnInstructions,
  OwnInstructionsVersion,
  OwnInstructionsWrite,
} from '../../shared/own-instructions'
import type { ActedBy } from '../../shared/who-did-it'

export interface AgentKnowledge {
  ownInstructionsOf(profile: string): Promise<OwnInstructions>
  configuredLayerFor(profile: string): Promise<string | null>
  writeOwnInstructions(said: OwnInstructionsWrite, at: number): Promise<OwnInstructionsVersion | null>
  undoOwnInstructions(
    profile: string,
    expectedVersion: number,
    by: ActedBy,
    at: number,
  ): Promise<OwnInstructionsVersion | null>
  instructionUnread(profile: string): Promise<InstructionUnread>
  markInstructionsSeen(profile: string, version: number, by: ActedBy): Promise<boolean>
  memoryAmendmentsOf(profile: string): Promise<readonly MemoryAmendment[]>
  writeMemoryAmendment(said: MemoryAmendmentWrite, at: number): Promise<MemoryAmendment | null>
  beginMemoryAmendment(said: MemoryAmendmentWrite, at: number): Promise<MemoryAmendment | null>
  settleMemoryAmendment(
    profile: string,
    id: string,
    actual: MemoryObservation,
    by: ActedBy,
  ): Promise<boolean>
  hasPendingMemoryAmendment(profile: string): Promise<boolean>
  memoryAmendment(profile: string, id: string): Promise<MemoryAmendment | null>
}
