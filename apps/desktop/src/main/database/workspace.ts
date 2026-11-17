import type { PieceRow } from '../../shared/task-contracts'
import type { LeftRunning } from '../db/turn-evidence-read'
import type { NotStartedBecause } from '@brobot2/runtime'
import type { WakeAdmissionPlan } from '../../shared/schedule-wake-admission'
import type { ConversationAttempts, ToldNotice } from '../schedule-attempts-file'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { KeptAttempts } from '../schedule-attempts-file'
import type { KeptUsage } from '../provider-usage-file'
import type { KeptCuts, CutRecord, CutState, LifeRecord, NotContinuedBecause } from '../turns-the-app-cut-file'
import type { KeptProfileExecution, ProfileExecution, ProfileExecutionRead, ProfileKind, NormalWorkerPool, NormalWorkerAssignment } from '../profile-execution-file'
import type { SkillDetail, SkillDraft, SkillPage, SkillResolution, SkillSelection } from '../../shared/skills-catalogue'
import type { VerifiedBuiltInSkills } from '../skills/built-in-catalogue'
import type { SavedPersonalSkill } from '../skills/shared-library'

export type { LeftRunning } from '../db/turn-evidence-read'
export type { ConversationAttempts, KeptAttempts, ToldNotice } from '../schedule-attempts-file'

/** Persistence for the one archived cache owned by the host. */
export interface ArchivedStorage {
  read(): Promise<ReadonlyMap<string, number>>
  add(ids: readonly string[], at: number): Promise<void>
  remove(ids: readonly string[]): Promise<void>
}

export interface SignInChanges {
  read(): Promise<ReadonlyMap<Provider, number>>
  write(changed: ReadonlyMap<Provider, number>): Promise<void>
}

/** One repeating run and the start owed before its nominal minute. */
export interface RunOwed {
  readonly job: string
  readonly making: string
  readonly runAt: number
  readonly startAt: number
  /** Consecutive starts left unanswered by the provider, including this one. */
  readonly unanswered: number
}

export interface AttemptsKept {
  read(): Promise<KeptAttempts>
  write(kept: KeptAttempts): Promise<void>
  of(conversation: string): Promise<ConversationAttempts>
  recordExternalStart(conversation: string, admission: WakeAdmissionPlan, runs: readonly RunOwed[], now: number): Promise<void>
  recordTold(conversation: string, words: readonly ToldNotice[], now: number): Promise<void>
  settleNotices(conversation: string, notices: readonly ToldNotice[], now: number): Promise<void>
  markResetUnrecorded(conversation: string, at: number): Promise<void>
  noteNotStarted(conversation: string, said: Readonly<Record<string, NotStartedBecause>>, now: number): Promise<void>
  forgetJobs(conversation: string, named: readonly string[], now: number): Promise<void>
  reserveStart(
    conversation: string,
    admission: WakeAdmissionPlan,
    runs: readonly RunOwed[],
    now: number,
    reservedBefore?: ConversationAttempts,
  ): Promise<ConversationAttempts>
  releaseStart(conversation: string, before: ConversationAttempts, now: number): Promise<void>
  forgetConversations(conversations: readonly string[]): Promise<void>
}

export type { KeptReading, KeptUsage } from '../provider-usage-file'
export type { CutRecord, CutState, KeptCuts, LifeRecord, NotContinuedBecause } from '../turns-the-app-cut-file'
export type { KeptProfileExecution, ProfileExecution, ProfileExecutionRead, ProfileKind } from '../profile-execution-file'

export interface UsageKept {
  read(): Promise<KeptUsage>
  write(usage: KeptUsage): Promise<void>
}

export interface CutBookSnapshot {
  readonly readable: boolean
  readonly kept: KeptCuts
}

export interface CutTurnInput {
  readonly conversation: string
  readonly turn: string
  readonly generation: number
  readonly provider: Provider
  readonly profile: string
  readonly expected: string | null
  readonly noticeId: string
  readonly aPersonStartedIt: boolean
  readonly aContinuation: boolean
  readonly at: number
}

export type QuitSessionInput = Omit<CutTurnInput, 'turn' | 'generation' | 'aContinuation' | 'noticeId'>

export interface StoppedTurnInput extends Omit<CutTurnInput, 'at' | 'noticeId'> {
  readonly blocked: boolean
  readonly piecesItNamed: readonly string[]
}

export interface LaunchCutContinuation {
  readonly conversation: string
  readonly noticeId?: string
  readonly piece: string | null
}

export interface RecordedCut {
  readonly record: CutRecord
  readonly piece: string | null
}

export interface CutsKept {
  read(): Promise<KeptCuts>
  write(kept: KeptCuts): Promise<void>
  hydrate(now: number): Promise<void>
  snapshot(): Promise<CutBookSnapshot>
  transition(conversation: string, noticeId: string, from: CutState, state: CutState, at: number): Promise<boolean>
  end(conversation: string, noticeId: string, why: NotContinuedBecause, at: number): Promise<boolean>
  reconcileLaunch(leftRunning: readonly LeftRunning[], launchedAt: number, now: number, owners?: readonly string[]): Promise<readonly LaunchCutContinuation[]>
  recordQuit(cuts: readonly QuitSessionInput[]): Promise<boolean>
  recordProgramCut(input: StoppedTurnInput): Promise<RecordedCut | null>
  recordLimitCut(input: StoppedTurnInput, limit: { readonly resetsAt?: number; readonly creditsRequired?: boolean }): Promise<RecordedCut | null>
  recordLife(conversation: string, life: LifeRecord): Promise<boolean>
  forgetConversations(conversations: readonly string[]): Promise<void>
}

export interface ProfileBookSnapshot {
  readonly read: ProfileExecutionRead
  readonly conflicts: readonly string[]
}

export interface ProfileHydration extends ProfileBookSnapshot {
  readonly changed: boolean
  readonly warning?: { readonly kind: 'read' | 'settle'; readonly message: string }
}

export interface NormalWorkerReservation {
  readonly identity: string
  readonly identityCreatedAt: number
  readonly giver: string
  readonly conversation: string
  readonly number: number
  readonly newborn: boolean
  readonly poolToAdd?: NormalWorkerPool
  readonly assignment: NormalWorkerAssignment
}

export type WorkspaceServiceAgent =
  | { readonly is: 'normal' | 'unknown'; readonly why?: string }
  | { readonly is: 'service'; readonly identity: string; readonly conversation: string | null }

export interface WorkspaceServiceQueue {
  readonly blocking: readonly PieceRow[]
  readonly waiting: readonly PieceRow[]
}

export interface ProfileExecutionKept {
  read(): Promise<ProfileExecutionRead>
  write(kept: KeptProfileExecution): Promise<void>
  hydrate(owned: boolean): Promise<ProfileHydration>
  snapshot(): Promise<ProfileBookSnapshot>
  flushReconciled(): Promise<void>
  kindOf(profile: string): Promise<ProfileKind | 'unknown'>
  serviceAgent(profile: string): Promise<WorkspaceServiceAgent>
  serviceOf(conversation: string, rootless?: boolean): Promise<string | 'unknown' | null>
  servicesAreOn(): Promise<boolean>
  queueOf(conversation: string): Promise<WorkspaceServiceQueue | null>
  pieceItIsOn(conversation: string): Promise<PieceRow | null>
  servicePieceToContinue(conversation: string, piecesItNamed: readonly string[]): Promise<string | false | null>
  createService(identity: string, identityCreatedAt: number): Promise<void>
  reserveService(identity: string, conversation: string, profile: string): Promise<void>
  finishServiceReservation(identity: string, conversation: string, completed: boolean): Promise<void>
  serviceConversationIs(identity: string, conversation: string, phase: 'going' | 'gone' | 'kept'): Promise<void>
  markNormalPoolsRemoving(pools: readonly { identity: string; giver: string }[]): Promise<void>
  retire(identity: string): Promise<ProfileExecution | null>
  settleRetired(identity: string, was: ProfileExecution, stays: boolean): Promise<void>
  prepareNormalWorker(input: NormalWorkerReservation): Promise<void>
  bindNormalWorker(identity: string, giver: string, number: number, conversation: string): Promise<void>
  releaseNormalAssignment(identity: string, identityCreatedAt: number, giver: string, conversation: string, piece: string): Promise<void>
  setServicesOn(on: boolean): Promise<void>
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
  readonly archived: ArchivedStorage
  readonly signInChanges: SignInChanges
  readonly usageKept: UsageKept
  readonly profileExecution: ProfileExecutionKept
  readonly scheduleAttempts: AttemptsKept
  readonly turnsTheAppCut: CutsKept
  readonly draftWriter: DraftWriter
  readonly connections: ProviderConnections
  recordQuitOpen(conversations: readonly string[], at: number): Promise<void>
  savedDraftsBook(): Promise<unknown>
  legacyPersonalSkillsPage(offset: number): Promise<LegacyPersonalSkillsPage>
}

export { scheduleAttemptsInMemory } from './sqlite/workspace/schedule-attempts-owner'
