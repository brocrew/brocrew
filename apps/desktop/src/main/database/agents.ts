import type { Provider } from '@brobot2/shared'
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

export type OwnNotesSeenMark =
  { readonly accepted: false } | { readonly accepted: true; readonly advanced: boolean }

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
  markOwnNotesSeen(profile: string, throughVersion: number, by: ActedBy): Promise<OwnNotesSeenMark>
}

/**
 * Runs inside a rules write: what it records is kept with that write or not at all, and a throw
 * keeps nothing. What it answers runs once the write is kept, before the command resolves.
 */
export type InTheSameWrite = () => () => void

/**
 * What an agent's standing rules write, as awaited commands (card 327). A rules change and the
 * asks it ends are one write: each command runs its step inside it.
 */
export interface AgentRulesBook {
  /** The version written with the asks the step ends, or `null` when it was not written. */
  writeRulesEndingAsks(
    said: OwnInstructionsWrite,
    at: number,
    inTheSameWrite: InTheSameWrite,
  ): Promise<OwnInstructionsVersion | null>
  /** The version the undo wrote with the asks the step ends, or `null` when it was not written. */
  undoRulesEndingAsks(
    profileSlug: string,
    expectedVersion: number,
    by: ActedBy,
    at: number,
    inTheSameWrite: InTheSameWrite,
  ): Promise<OwnInstructionsVersion | null>
  /** Ends asks with no rules change: the step answers `null` when it ended nothing. */
  endAsks(inTheWrite: () => (() => void) | null): Promise<boolean>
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
  /** The provider it first starts on, kept only while none is saved; `true` when it was written. */
  keepItsFirstProvider(profileSlug: string, provider: Provider): Promise<boolean>
}
