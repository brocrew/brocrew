import type { RuntimeHostDeps } from '../host-dependencies'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type {
  AgentRuntime,
  AgentToolset,
  StartPhaseSink,
  SessionHandle,
  LaunchSetting,
} from '@brobot2/runtime'
import type { SelectedModel } from '../../../shared/model-choice-contracts'
import type { SessionSlot } from './session-slot'
import type { TextPackRead } from '../../skills/text-pack'
import type { PreparedBuiltInSkills } from '../../skills/prepare-built-in-skills'
import type { InstructionContext } from '../factory-text'
import type { ThreadLeadRow } from '../../db/session-store'
import type { WhatALaunchGave } from '../../../shared/what-this-agent-was-given'
import type {
  HistoryWindow,
  RuntimeChangeMessage,
  ResumedSession,
} from '../../../shared/runtime-ipc'
import type { RegistrationAndLedger } from './registration-and-ledger'
import type { HostedSession } from './hosted-session'
import type { KeptPromptStart } from '../../../shared/instruction-contracts'
import type { LeadInFront } from '../../../shared/human-answer-contracts'
import type {
  ReopenedEvent,
  LaunchedEvent,
  PendingCompactionEvent,
} from '../../../shared/conversation-events'
import type { ProviderLimitReads } from './provider-limits-and-person-reads'
import type { RuntimeEventSink } from '../conversation-caller'
import type { SessionLives } from '../../database/session-lives'

/** Live state and operations used to reopen and attach conversations. */
export interface ReopenAndAttachHost {
  readonly deps: RuntimeHostDeps
  prepareAHome(
    provider: Provider,
    profileId: string,
    sessionId?: string,
    connection?: ProviderConnection,
  ): Promise<{
    readonly home: string
    readonly loginRenewed: boolean
    readonly runtime?: AgentRuntime
  }>
  now(): number
  sessionLives(): SessionLives
  theSelectedModel(
    provider: Provider,
    profileSlug: string | null,
    named: { readonly model?: string; readonly effort?: string },
    connectionId?: string,
  ): Promise<SelectedModel>
  theSkillsForALaunch(
    slot: SessionSlot,
    provider: Provider,
    providerHome: string,
    pack: TextPackRead | undefined,
  ): Promise<PreparedBuiltInSkills | undefined>
  readLaunchInstructions(
    provider: Provider,
    cwd: string,
    providerHome: string,
    profile: string | null,
    parent: string | null,
    conversation: string,
    pack: TextPackRead | undefined,
  ):
    | (ReturnType<NonNullable<RuntimeHostDeps['readInstructions']>> & {
        context: InstructionContext
      })
    | undefined
  agentToolsForSession(sessionId: string): AgentToolset
  whyNotOurs(slot: SessionSlot): string | null
  awaitLaunch(
    slot: SessionSlot,
    opening: { readonly provider: Provider; readonly kind: 'fresh' | 'resume' },
    launch: (startPhases: StartPhaseSink) => Promise<SessionHandle>,
    connection?: ProviderConnection,
  ): Promise<SessionHandle>
  readThreadLeads(
    sessionId: string,
    before: number,
    signal?: AbortSignal,
  ): Promise<readonly ThreadLeadRow[] | null>
  runtimeWithPlugins(
    runtime: AgentRuntime,
    provider: Provider,
    profileId: string | null,
  ): AgentRuntime
  theWorkFoldersALaunchCarries(conversation: string): string[]
  aFolderThatIsGoneAsARefusal(error: unknown, cwd: string, id: string): unknown
  withinTheLeadsGrace(
    read: Promise<readonly ThreadLeadRow[] | null>,
  ): Promise<readonly ThreadLeadRow[] | null>
  handBack(slot: SessionSlot, handle: SessionHandle): Promise<void>
  whatALaunchGave(
    provider: Provider,
    sessionId: string,
    toolset: AgentToolset,
    reportedByTheProvider: readonly string[],
    read: ReturnType<NonNullable<RuntimeHostDeps['readInstructions']>> | undefined,
    contextIfUnsaid: () => InstructionContext,
    launchSettings?: readonly LaunchSetting<string>[],
    builtInSkills?: PreparedBuiltInSkills,
  ): WhatALaunchGave | null
  instructionContext(
    profileId: string | null,
    cwd: string,
    parentSessionId: string | null,
    conversation: string | null,
  ): InstructionContext
  historyWindow(sessionId: string, options: { before?: number; turns?: number }): HistoryWindow
  register(
    slot: SessionSlot,
    options: Parameters<RegistrationAndLedger['register']>[1],
  ): HostedSession
  keptStart(
    read: ReturnType<NonNullable<RuntimeHostDeps['readInstructions']>> | undefined,
    model: string | null,
  ): KeptPromptStart | undefined
  theLeadAReopenOwes(
    sessionId: string,
    launchGave: WhatALaunchGave | null,
    reopenedThreadLeads: readonly ThreadLeadRow[] | null,
  ): { leadOwed?: { readonly text: string; readonly is: LeadInFront['is'] } | null }
  takeQueuedCompaction(session: HostedSession, afterRepair: boolean): void
  record(session: HostedSession, write: () => void, table?: string): void
  readonly reopeningForWhatWaited: Set<string>
  finishItsReturnFromTheArchive(sessionId: string): string | undefined
  readonly reopenedOnAReplacedCopy: Set<string>
  publishOurs(
    session: HostedSession,
    event: ReopenedEvent | LaunchedEvent | PendingCompactionEvent,
  ): void
  renewalNotice(provider: Provider, renewed: boolean): { readonly loginRenewed?: string }
  putBackWhatWaitedForThisStart(session: HostedSession): void
  providerLimitDisclosures(
    ...args: Parameters<ProviderLimitReads['providerLimitDisclosures']>
  ): ReturnType<ProviderLimitReads['providerLimitDisclosures']>
  providerBlockDisclosure(
    ...args: Parameters<ProviderLimitReads['providerBlockDisclosure']>
  ): ReturnType<ProviderLimitReads['providerBlockDisclosure']>
  readonly slots: ReadonlyMap<string, SessionSlot>
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  attachHeldSession(
    sessionId: string,
    sink: RuntimeEventSink,
    how: 'attach' | 'claim',
  ): ResumedSession | null
}
