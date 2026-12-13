import type {
  OwnNotesBaseline,
  OwnNotesPage,
  OwnNotesReading,
  OwnNotesUnread,
  OwnNotesVersion,
  OwnNotesWrite,
} from '../../shared/own-notes'
import type { AgentIdentity, IdentityCreator } from '../../shared/agent-identity-contracts'
import type { NewAgent } from '../../shared/runtime-ipc-parts/identity'
import type { OwnInstructionsVersion, OwnInstructionsWrite } from '../../shared/own-instructions'
import type { ActedBy } from '../../shared/who-did-it'

export interface AgentNotes {
  currentOwnNotesOf(profile: string): Promise<OwnNotesPage | null>
  ownNotesOf(profile: string): Promise<OwnNotesReading | null>
  writeOwnNotes(
    profile: string,
    said: OwnNotesWrite,
    by: ActedBy,
    at: number,
  ): Promise<OwnNotesVersion | null>
  undoOwnNotes(
    profile: string,
    baseline: OwnNotesBaseline,
    by: ActedBy,
    at: number,
  ): Promise<OwnNotesVersion | null>
  ownNotesUnread(profile: string): Promise<OwnNotesUnread>
  markOwnNotesSeen(profile: string, throughVersion: number, by: ActedBy): Promise<boolean>
}

/**
 * What an agent's standing rules write outside a rules change, as awaited commands (card 327). A
 * rules change and the asks it settles stay one store transaction until they move together.
 */
export interface AgentRulesBook {
  markInstructionsSeen(profileSlug: string, version: number, by: ActedBy): Promise<boolean>
}

/**
 * What bringing an agent into existence writes, as awaited commands (card 327). Its name and its
 * first rules are two commands, as they were two writes: a name stays if its rules fail.
 */
export interface AgentCreationBook {
  /** The new identity, or `null` when the name is already one. */
  createAgentIdentity(said: NewAgent, by: IdentityCreator | null): Promise<AgentIdentity | null>
  /** Its creator's first version of its rules, or `null` when it was not written. */
  writeItsFirstRules(said: OwnInstructionsWrite, at: number): Promise<OwnInstructionsVersion | null>
}
