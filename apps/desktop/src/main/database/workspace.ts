import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { KeptAttempts } from '../schedule-attempts-file'
import type { KeptUsage } from '../provider-usage-file'
import type { KeptCuts } from '../turns-the-app-cut-file'
import type { KeptProfileExecution, ProfileExecutionRead } from '../profile-execution-file'
import type { SkillDetail, SkillDraft, SkillPage, SkillResolution, SkillSelection } from '../../shared/skills-catalogue'
import type { VerifiedBuiltInSkills } from '../skills/built-in-catalogue'
import type { SavedPersonalSkill } from '../skills/shared-library'

export type { ConversationAttempts, KeptAttempts, ToldNotice } from '../schedule-attempts-file'

/** The archived set, with mutations acknowledged only after their transaction commits. */
export interface ArchivedConversations {
  has(id: string): Promise<boolean>
  ids(): Promise<ReadonlySet<string>>
  archivedAt(id: string): Promise<number | null>
  add(ids: readonly string[], at: number): Promise<void>
  remove(ids: readonly string[]): Promise<void>
}

export interface SignInChanges {
  read(): Promise<ReadonlyMap<Provider, number>>
  write(changed: ReadonlyMap<Provider, number>): Promise<void>
}

export interface AttemptsKept {
  read(): Promise<KeptAttempts>
  write(kept: KeptAttempts): Promise<void>
}

export type { KeptReading, KeptUsage } from '../provider-usage-file'
export type { CutRecord, KeptCuts, LifeRecord, NotContinuedBecause } from '../turns-the-app-cut-file'
export type { KeptProfileExecution, ProfileExecution, ProfileExecutionRead } from '../profile-execution-file'

export interface UsageKept {
  read(): Promise<KeptUsage>
  write(usage: KeptUsage): Promise<void>
}

export interface CutsKept {
  read(): Promise<KeptCuts>
  write(kept: KeptCuts): Promise<void>
}

export interface ProfileExecutionKept {
  read(): Promise<ProfileExecutionRead>
  write(kept: KeptProfileExecution): Promise<void>
}

export interface DraftWriter {
  write(raw: unknown): Promise<void>
  expectQuitSaves(windows: number): Promise<void>
  quitSaves(): Promise<'saved' | 'failed'>
}

export interface ProviderConnections {
  list(provider: Provider, keySaved: boolean): Promise<ProviderConnection[]>
  resolve(selection: {
    readonly provider: Provider
    readonly connectionId?: string | null
    readonly keySaved: boolean
  }): Promise<ProviderConnection>
}


export interface WorkspaceSkillCatalogue {
  list(offset?: number, limit?: number): Promise<SkillPage>
  detail(id: string, versionId?: string): Promise<SkillDetail | null>
  resolve(identityId: string): Promise<SkillResolution>
  seedBuiltins(bundle: VerifiedBuiltInSkills): Promise<number>
  savePersonal(input: SkillDraft, expectedRevision: number, expectedVersionId?: string | null): Promise<number>
  select(identityId: string, id: string, value: SkillSelection, expectedRevision: number): Promise<number>
}

export interface SkillLaunchSnapshot {
  readonly revision: number
  readonly skills: readonly SkillDetail[]
  readonly identityId: string | null
}

export interface SkillLaunchSelections {
  read(profileId: string | null): Promise<SkillLaunchSnapshot>
  isCurrent(profileId: string | null, identityId: string | null): Promise<boolean>
}

export interface LegacyPersonalSkillsPage {
  readonly skills: readonly SavedPersonalSkill[]
  readonly more: boolean
}

export interface WorkspaceBooks {
  readonly archived: ArchivedConversations
  readonly signInChanges: SignInChanges
  readonly usageKept: UsageKept
  readonly profileExecution: ProfileExecutionKept
  readonly scheduleAttempts: AttemptsKept
  readonly turnsTheAppCut: CutsKept
  readonly draftWriter: DraftWriter
  readonly connections: ProviderConnections
  savedDraftsBook(): Promise<unknown>
  legacyPersonalSkillsPage(offset: number): Promise<LegacyPersonalSkillsPage>
}
