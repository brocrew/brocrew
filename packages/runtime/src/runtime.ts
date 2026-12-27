import type { ManagedPluginObserver } from './managed-plugin-observation'
import type { ManagedPluginMcpServer } from './managed-plugin-mcp'
import type { Provider, SessionStatus } from '@brobot2/shared'
import type { ChildInputOutcome, ChildThreadState } from './child-conversation'
import type { CommandTail } from './command-output'
import type { ToolAnswer } from './tool-answer'
import type { RuntimeEvent } from './events'
import type { PermissionDecision, UserInputResponse } from './permission'
import type { SessionAccount } from './session-account'
import type { SessionRef } from './session-ref'
import type { AgentToolset } from './agent-tools'
import type { ExternalMcpReach } from './external-mcp'
import type { LaunchSetting } from './launch-settings'
import type { ProviderCommandAnswer } from './provider-commands'

export interface BuiltInSkillsContext {
  readonly root: string
  readonly skills: readonly {
    readonly name: string
    readonly description: string
    readonly path: string
  }[]
}

export type StartPhase =
  | 'transcript-found'
  | 'credentials-read'
  | 'rules-read'
  | 'boot-gate-entered'
  | 'boot-gate-passed'
  | 'spawned'
  | 'initialize-sent'
  | 'initialized'
  | 'boot-gate-released'
  | 'skills-registered'
  | 'thread-sent'
  | 'thread-answered'
  | 'validated'

/** Told each {@link StartPhase} as a launch reaches it; `bytes` is the size of the thread's answer. */
export type StartPhaseSink = (phase: StartPhase, detail?: { readonly bytes?: number }) => void

/** Reporting a launch phase must never throw into the launch it describes. */
export function phasesOf(sink: StartPhaseSink | undefined): StartPhaseSink {
  return (phase, detail) => {
    try {
      sink?.(phase, detail)
    } catch {
      // Reporting a phase must never stop the launch it reports on.
    }
  }
}

export interface ProviderRuntimeContext {
  /** Whether another agent started this conversation; supplied again on resume. */
  startedByAgent?: boolean
  /** Absolute, app-owned per-profile state directory for this provider. */
  providerHome: string
  /** Forward progress restarts the host's launch idle timeout. */
  startPhases?: StartPhaseSink
  builtInSkills?: BuiltInSkillsContext
  /** The writable skills root shared by every profile. */
  sharedSkillsRoot?: string
  /** Where every agent may put throwaway files. */
  tempFolder?: string
  /** Where the provider's program keeps its own scratch files for this conversation. */
  scratchFolder?: string
  /**
   * The agent's own folder, when `cwd` is one the app chose for its conversations: answers to stop
   * asking and instructions kept there count in `cwd` too, and its files are as open to the agent
   * as those in `cwd` ({@link ownFolderBeside}). Absent when somebody named `cwd`.
   */
  agentFolder?: string
  /** Hide retained native originals before a provider reads its skill catalogue. */
  beforeSkillDiscovery?: () => Promise<void>
  approvalMode?: ApprovalMode
  /** Effort is a provider-defined request restored on resume, not a report of what ran. */
  reasoningEffort?: ReasoningEffort
  /** Absent sends no model, leaving the choice to the provider. */
  model?: string
  planMode?: boolean
  /** Keep launch planning and its later release separate so resume can restore both facts. */
  planModeEnded?: boolean
  /** Cancels the launch; a returned handle is ended with close(). */
  signal?: AbortSignal

  agentTools?: AgentToolset
  externalMcp?: ExternalMcpReach
  managedPluginMcp?: readonly ManagedPluginMcpServer[]
  observeManagedPlugins?: ManagedPluginObserver
  /**
   * Offers the app a notice the provider wrote itself and would start a turn for. True once the app
   * has recorded it, to send it later: the provider then starts nothing.
   */
  keepsNotice?: (notice: string) => Promise<boolean>
  /** Extra work folders replace the prior grant list and must be supplied again on resume. */
  workFolders?: readonly string[]
}

/** The agent's own folder, when `cwd` is another one. */
export function ownFolderBeside(cwd: string, agentFolder: string | undefined): readonly string[] {
  return agentFolder === undefined || agentFolder === cwd ? [] : [agentFolder]
}

/** A provider-defined effort name; not validated here. */
export type ReasoningEffort = string

/** An absent or blank effort leaves the provider choice alone instead of inventing a default. */
export function resolveReasoningEffort(
  context: { reasoningEffort?: unknown } | undefined,
): ReasoningEffort | undefined {
  const value = context?.reasoningEffort
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

export interface ModelChoice {
  /** The id to send as {@link ProviderRuntimeContext.model}. The provider's own vocabulary. */
  id: string
  /** What to call it in a menu. Falls back to the id when a provider offers no display name. */
  label: string
  /** The model an alias id points at; the id is still what is sent. */
  resolvesTo?: string
  isDefault?: true
  /** Set when the model is known not to work here: why, in a few words. It cannot be chosen. */
  unusable?: string
  /** One line about what it is for, when the provider supplies one. */
  description?: string
  /** A provider notice about this model, such as its successor. */
  note?: string
  /** Absent means effort choices were not reported, not that none are supported. */
  efforts?: readonly EffortChoice[]
  /** Codex reports its own; for Claude it is the app's fallback. */
  defaultEffort?: string
}

export interface EffortChoice {
  /** The value to send as {@link ProviderRuntimeContext.reasoningEffort}. Provider vocabulary. */
  id: string
  label: string
  description?: string
}

/** Absent agent fields mean the provider has not reported them. */
export interface AgentInfo {
  /** The effective model, as the provider names it. */
  model?: string
  /** Consult reasoningEffortReported before presenting an effort request as provider fact. */
  reasoningEffort?: string
  /** False marks our request; true, a provider report. */
  reasoningEffortReported?: boolean
}

/** Requested values take effect when a turn adopts them. */
export interface SessionSettingsState {
  /** The model we are asking for, or `undefined` where we are asking for none. */
  model: { effective: string | undefined; requested: string | undefined }
  /** The effort we are asking for, or `undefined` where we are asking for none. */
  reasoningEffort: {
    effective: ReasoningEffort | undefined
    requested: ReasoningEffort | undefined
  }
  /** False covers both never planned and released; consult planModeEnded when that distinction matters. */
  planMode: { effective: boolean; requested: boolean }
}

/** An absent mode is treated as 'ask'. */
export type ApprovalMode = 'ask' | 'auto'

export interface ApprovalModeState {
  effective: ApprovalMode
  /** What it will run under from its next turn — the same value unless a change is pending. */
  requested: ApprovalMode
}

export function isAutoApprove(context: { approvalMode?: ApprovalMode }): boolean {
  return context.approvalMode === 'auto'
}

export interface StartOptions extends ProviderRuntimeContext {
  /**
   * The handle this one takes the place of, already closed, when a conversation is opened again in
   * place. A runtime that knows the conversation by more than its ref keeps what it was known by.
   */
  replaces?: SessionHandle
  /** So the caller can close a handle whose handshake then fails. */
  onSessionCreated?: (handle: SessionHandle) => void
  /** Working directory the session runs in; becomes part of its `SessionRef`. */
  cwd: string
  /**
   * Append freshly composed instructions without replacing the provider system prompt.
   * SessionRef keeps no hint: Nothing about it is persisted, and that is the design rather than a leftover.
   * On resume the host reads the current files again rather than replaying a hint from the ref.
   * what this layer GUARANTEES is the additive HAND-OFF to the provider, the last step this app observes.
   * `HO-023` §7 is WITHDRAWN. The factory layer carries BEHAVIOUR. Safety lives in the rails.
   * A Codex collaborationMode update TAKES PRECEDENCE over developerInstructions from the mode switch onwards.
   * This exposure is latent: the app passes Codex no system hint; its conversation text rides the first message of each life.
   * Do not measure it now or build a re-assert; the existing trigger is beside the factory text in
   * apps/desktop/src/main/runtime/factory-text.ts.
   */
  systemHint?: string
  ultracode?: boolean
}

export interface ResumeOptions extends ProviderRuntimeContext {
  /** The folder as it was given, where the provider may have noted its real path. */
  cwd?: string
  /** As {@link StartOptions.replaces}. */
  replaces?: SessionHandle
  /**
   * The key the conversation's last launch on a server was recorded under. This one is launched
   * under the key that follows it, so the app can ask for it there without having heard back.
   */
  lastServerSessionKey?: string
  /** So the caller can close a handle whose handshake then fails. */
  onSessionCreated?: (handle: SessionHandle) => void
  /** Compose instructions again on resume so profile edits take effect instead of replaying an old snapshot. */
  systemHint?: string
}

export interface AgentRuntime {
  readonly provider: Provider
  /** Lets a managed reopen start fresh when an unused session's resume finds it missing. */
  readonly canRecreateMissingUnusedSession?: boolean

  start(opts: StartOptions): Promise<SessionHandle>

  resume(ref: SessionRef, options: ResumeOptions): Promise<SessionHandle>

  listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]>
}

/** Who wrote a turn; an absent origin is unknown, not a person. */
export type TurnProvenance =
  | { readonly kind: 'person' }
  | {
      readonly kind: 'peer'
      readonly from: string
      readonly name?: string
    }

/** What a compaction request came to, in words the app shows as they are. */
export type CompactResult =
  | { readonly compacted: true; readonly note?: string }
  | { readonly compacted: false; readonly reason: string }

/** Resolving means the new list was taken, even if some servers could not connect. */
export interface ManagedPluginRefreshResult {
  readonly failed: readonly string[]
}

export interface SessionHandle {
  /** True while the handle is closing; the host sends it no new turn. */
  isRetiring?(): boolean
  /** Refresh only at a turn boundary; absent means this provider needs a managed reopen. */
  refreshManagedPlugins?(
    servers: readonly ManagedPluginMcpServer[],
    reconnect?: readonly string[],
  ): Promise<ManagedPluginRefreshResult | void>
  /**
   * Sets which managed servers turns wait for: those matching a route this handle was launched
   * with.
   */
  awaitManagedPlugins?(servers: readonly ManagedPluginMcpServer[]): void
  /** Fresh failed managed-server names; empty means ready, undefined means unknown. */
  managedPluginHealth?(
    servers: readonly ManagedPluginMcpServer[],
  ): Promise<readonly string[] | undefined>

  /** Null until the provider confirms the session; Claude does so at its first init. */
  readonly ref: SessionRef | null

  /** A requested launch id identifies a possible transcript, not a confirmed resumable session ref. */
  readonly launchedAs?: string | null

  readonly agentInfo?: AgentInfo

  /** The provider process this handle spawned, if any. */
  readonly providerPid?: number | undefined

  /**
   * Resolves on observed process exit and cleanup, not a timeout; absence is unknown. Repeated
   * calls share the same promise.
   */
  awaitProcessExit?(): Promise<void> | undefined

  /** Expose the provider-reported instruction paths in order, not a new read of their contents. */
  readonly instructionSources?: readonly string[]

  /** Launch settings are the adapter request; absence means the adapter did not report them. */
  readonly launchSettings?: readonly LaunchSetting<string>[]

  /** A latched launch-login change; Claude includes renewal, while Codex distinguishes account changes. */
  readonly signInSuperseded?: boolean

  /** Check at a turn boundary because inspecting the machine login can require a Keychain read. */
  /** 'ended': this program's login has ended and a renewal would cure it; not a replacement. */
  checkSignIn?(): Promise<boolean | 'ended'>
  /** Identify the sign-in copy used at launch only when the provider keeps per-profile copies. */
  signInCopyAtLaunch?(): unknown

  /** Whether the login now is certainly of the launch's account; no whenever that is not known. */
  signInIsTheSameAccount?(): Promise<boolean>

  /** The launch account's tag, read at launch, or null. */
  signInTag?(): string | null

  /** Ask the provider for its account: undefined is unreported and null is no named account. */
  account?(): SessionAccount | null | undefined

  /**
   * onInputAccepted runs when the provider takes this input, which may be after send resolves.
   * onWaitingToSend lets the caller show a held input until preparation ends or it is cancelled.
   */
  send(
    text: string,
    origin?: TurnProvenance,
    onInputAccepted?: () => void,
    onWaitingToSend?: (cancel: () => boolean) => void,
  ): Promise<void>

  /** Starts a turn with no new input, so the provider answers the message it already holds. */
  carryOn?(): Promise<void>

  /** Fetch and publish current provider commands; rejection or absence is not an empty catalogue. */
  providerCommands?(): Promise<ProviderCommandAnswer>

  /**
   * Starts the provider's own compaction as a turn. A provider that cannot compact says why; one
   * that ignores instructions says so in a note.
   */
  compact(instructions?: string): Promise<CompactResult>

  /** Single-consumer normalized events preserve unmapped provider payloads as unknown events. */
  events(): AsyncIterable<RuntimeEvent>

  respondPermission(id: string, decision: PermissionDecision): Promise<void>

  respondUserInput(id: string, response: UserInputResponse): Promise<void>

  readonly approval: ApprovalModeState

  /** Session-wide tool grants this app knows of; the provider may hold others. */
  readonly blanketGrants: readonly string[]

  /** Takes effect from the next turn; the running turn keeps its mode. */
  setApprovalMode(mode: ApprovalMode): Promise<void>

  /** Effective settings are our turn request; consult agentInfo for provider-confirmed facts. */
  readonly settings: SessionSettingsState

  /** Record the next-turn model request; a provider rejection is reported when that turn starts. */
  setModel(model: string | undefined): Promise<void>

  /** Takes effect from the next turn; Codex leaves the vocabulary to the provider. */
  setReasoningEffort(effort: ReasoningEffort | undefined): Promise<void>

  setPlanMode(on: boolean): Promise<void>

  /** Replace work-folder grants at the next turn boundary and roll back if that turn fails to start. */
  setWorkFolders(folders: readonly string[]): void

  /** Effective folders are the last turn request, not a provider report; requested folders belong to the next turn. */
  readonly workFolders: {
    readonly effective: readonly string[]
    readonly requested: readonly string[]
  }

  /** True means this app can release planning; false also covers planning whose exit belongs to the provider. */
  readonly planNeedsGoAhead: boolean

  /** The provider may still report the turn completed if it had already finished. */
  interrupt(): Promise<void>

  /** An explicit stop also ends work that the stopped turn left running, where the adapter supports it. */
  endEverythingTheTurnStarted?(): void

  /** True does not mean it ended; its ended event says that. */
  stopBackgroundWork?(id: string): Promise<boolean>

  /** Reads a child's state without sending it input. */
  childState?(childId: string): Promise<ChildThreadState>

  /** Refusals come back as outcomes; transport failures reject. */
  childInput?(childId: string, text: string): Promise<ChildInputOutcome>

  /** Read the held command tail; a remote handle asks its service. Null is unheld. */
  commandOutput?(toolCallId: string): CommandTail | null | Promise<CommandTail | null>

  /** Read the held answer; a remote handle asks its service. Empty parts are a real empty answer. */
  toolAnswer?(toolCallId: string): ToolAnswer | null | Promise<ToolAnswer | null>

  /** The current cached status (does not re-query the provider). */
  status(): SessionStatus

  /**
   * Holds the session waiting until the returned release is called; later release calls do nothing.
   */
  waitForAPerson(): () => void

  /**
   * 'app-quit' or 'conversation-close' lets an adapter clean up work when its session is deliberately
   * closed. 'sign-in-asked-after': the app still asks this handle its sign-in once closed.
   */
  close(reason?: 'app-quit' | 'conversation-close' | 'sign-in-asked-after'): Promise<void>

  /** The app asks this closed handle nothing more; a host on its machine stops answering for it. */
  letGo?(): void
}

/** A failed resume retains its requested ref and cause; it must not silently create a fresh session. */
export class ResumeError extends Error {
  readonly ref: SessionRef

  /** True only when the adapter confirmed the session is missing. */
  readonly noSuchSession: boolean

  constructor(
    ref: SessionRef,
    message: string,
    options?: { cause?: unknown; noSuchSession?: boolean },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'ResumeError'
    this.ref = ref
    this.noSuchSession = options?.noSuchSession === true
  }
}

/** Display at most this many characters from the first provider refusal line. */
export const START_REFUSED_SAID_MAX = 300

/** A provider answered with a start refusal; unusable or missing responses use StartFailed instead. */
export class StartRefused extends Error {
  readonly said: string | null
  readonly requiredToolsTimedOut: boolean
  /** {@link said} is this app's own sentence, which any agent may read, and not the provider's. */
  readonly isOurWords: boolean
  /** Its connection can't be used now, as a check of that connection says too. */
  readonly byItsConnection: boolean

  constructor(
    provider: Provider,
    /** What the provider was asked, for the log — e.g. `thread/start`. */
    asked: string,
    providerWords: string | null,
    options: {
      readonly cause: unknown
      readonly requiredToolsTimedOut?: boolean
      readonly isOurWords?: boolean
      readonly byItsConnection?: boolean
    },
  ) {
    // Keep the complete provider message in the log; said is the displayed first line.
    super(`${provider} refused ${asked}: ${providerWords ?? 'it gave no reason'}`, {
      cause: options.cause,
    })
    this.said = firstLineOf(providerWords)
    this.requiredToolsTimedOut = options.requiredToolsTimedOut === true
    this.isOurWords = options.isOurWords === true
    this.byItsConnection = options.byItsConnection === true
  }
}

/** Remove provider UUIDs from the displayed refusal while the log retains the complete reason. */
const AN_ID_IN_ITS_WORDS = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi

/** {@link StartRefused.said}'s shape: the first non-blank line, no UUID in it, bounded, or `null`. */
function firstLineOf(words: string | null): string | null {
  const line = words
    ?.split('\n')
    .map((one) => one.replace(AN_ID_IN_ITS_WORDS, '…').trim())
    .find((one) => one !== '')
  if (line === undefined) return null
  const chars = [...line]
  return chars.length <= START_REFUSED_SAID_MAX
    ? line
    : `${chars.slice(0, START_REFUSED_SAID_MAX - 1).join('')}…`
}

/** An unusable provider start response; spawn errno and app cancellation retain their own error shapes. */
export class StartFailed extends Error {
  /** What its program printed as it ended; absent when it printed nothing. */
  readonly printed: string | undefined
  /** The program itself ended, rather than answering with something a start cannot use. */
  readonly programEnded: boolean

  constructor(
    message: string,
    options: {
      readonly cause?: unknown
      readonly printed?: string | undefined
      readonly programEnded?: boolean
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.printed = options.printed
    this.programEnded = options.programEnded ?? false
  }
}

/** Use the nearest matching error class on the cause chain; bounded traversal also ends loops. */
export function onItsChain<T>(
  error: unknown,
  kind: abstract new (...args: never[]) => T,
): T | null {
  const passed = new Set<unknown>()
  let wrapped: unknown = error
  while (
    wrapped !== null &&
    typeof wrapped === 'object' &&
    !passed.has(wrapped) &&
    passed.size < 16
  ) {
    if (wrapped instanceof kind) return wrapped
    passed.add(wrapped)
    wrapped = (wrapped as { cause?: unknown }).cause
  }
  return null
}

export function startRefusalOf(error: unknown): StartRefused | null {
  return onItsChain(error, StartRefused)
}

export function startFailureOf(error: unknown): StartFailed | null {
  return onItsChain(error, StartFailed)
}

/** Only these temporary resource shortages are expected to clear without a person changing the setup. */
export const TRANSIENT_SETUP_CODES = ['EMFILE', 'ENFILE', 'EAGAIN', 'ENOMEM'] as const

export type TransientSetupCode = (typeof TRANSIENT_SETUP_CODES)[number]

/** The nearest string errno decides; do not skip an outer permanent cause to find a transient inner cause. */
export function transientSetupFailureOf(error: unknown): TransientSetupCode | null {
  const seen = new Set<unknown>()
  let link: unknown = error
  while (link !== null && typeof link === 'object' && !seen.has(link) && seen.size < 16) {
    seen.add(link)
    const code = (link as { code?: unknown }).code
    if (typeof code === 'string') {
      return (TRANSIENT_SETUP_CODES as readonly string[]).includes(code)
        ? (code as TransientSetupCode)
        : null
    }
    link = (link as { cause?: unknown }).cause
  }
  return null
}

/** Classify only a nearest spawn errno outside the transient set as a program failure requiring action. */
export function spawnNoWaitClearsOf(error: unknown): string | null {
  const walked = new Set<unknown>()
  let at: unknown = error
  while (at !== null && typeof at === 'object' && !walked.has(at) && walked.size < 16) {
    walked.add(at)
    const { code, syscall } = at as { code?: unknown; syscall?: unknown }
    if (typeof code === 'string') {
      const itWasASpawn = typeof syscall === 'string' && syscall.startsWith('spawn')
      const aWaitClearsIt = (TRANSIENT_SETUP_CODES as readonly string[]).includes(code)
      return itWasASpawn && !aWaitClearsIt ? code : null
    }
    at = (at as { cause?: unknown }).cause
  }
  return null
}

/** Folder-write failures require action; EEXIST counts only for mkdir, since an open lock may clear. */
export const FOLDER_CODES_A_PERSON_MUST_FIX = [
  'EACCES',
  'EPERM',
  'EROFS',
  'ENOSPC',
  'EDQUOT',
  'ENOTDIR',
] as const

/** Read-only syscalls do not describe a failure to create or write a folder. */
const READ_ONLY_SYSCALLS: readonly string[] = [
  'access',
  'fstat',
  'lstat',
  'opendir',
  'read',
  'readdir',
  'readlink',
  'realpath',
  'scandir',
  'stat',
  'statfs',
]

/** Classify the nearest folder-write errno, excluding spawn, read and provider-resume failures. */
export function folderAPersonMustFixOf(
  error: unknown,
  /** An open counts as a write only on a launch path that performs writes; readers pass false. */
  opensAreWrites = true,
): { readonly code: string; readonly path: string | null; readonly syscall: string | null } | null {
  const visited = new Set<unknown>()
  let step: unknown = error
  while (step !== null && typeof step === 'object' && !visited.has(step) && visited.size < 16) {
    visited.add(step)
    // Provider resume failures are handled by their own cause readers.
    if (step instanceof ResumeError) return null
    const { code, syscall, path } = step as { code?: unknown; syscall?: unknown; path?: unknown }
    if (typeof code === 'string') {
      const aSpawnsCode = typeof syscall === 'string' && syscall.startsWith('spawn')
      const aRead =
        typeof syscall === 'string' &&
        (READ_ONLY_SYSCALLS.includes(syscall) || (syscall === 'open' && !opensAreWrites))
      const aPersonMustFixIt =
        (FOLDER_CODES_A_PERSON_MUST_FIX as readonly string[]).includes(code) ||
        (code === 'EEXIST' && syscall === 'mkdir')
      return !aSpawnsCode && !aRead && aPersonMustFixIt
        ? {
            code,
            path: typeof path === 'string' ? path : null,
            syscall: typeof syscall === 'string' ? syscall : null,
          }
        : null
    }
    step = (step as { cause?: unknown }).cause
  }
  return null
}
