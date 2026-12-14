import type { ManagedPluginMcpServer } from '../managed-plugin-mcp'
import type { ManagedPluginObserver } from '../managed-plugin-observation'
import { randomUUID } from 'node:crypto'
import { qualifyWith } from '../tool-inventory'
import { CLAUDE_TOOL_NAMING } from './tool-naming'
import type { AgentToolset } from '../agent-tools'
import type {
  AccountInfo,
  EffortLevel,
  ElicitationRequest,
  ElicitationResult,
  ModelInfo,
  PermissionMode,
  PermissionResult,
  SDKMessage,
  SDKMessageOrigin,
  SDKUserMessage,
  Settings,
} from '@anthropic-ai/claude-agent-sdk'
import type { SessionStatus } from '@brobot2/shared'
import { type ClaudeChildWitness, finishClaudeChild } from './claude-child'
import {
  ClaudeToolInventory,
  type ClaudeMcpQuery,
  type ManagedPluginMcpBuilder,
} from './claude-tool-inventory'
import { ClaudeRequests } from './claude-requests'
import { ApprovalModeSwitch, type ApprovalModeState } from '../approval-mode'
import { NextTurnSetting } from '../next-turn'
import type { RuntimeEvent } from '../events'
import type { PermissionDecision, UserInputResponse } from '../permission'
import {
  type AgentInfo,
  type ApprovalMode,
  type ReasoningEffort,
  type SessionHandle,
  type ManagedPluginRefreshResult,
  type SessionSettingsState,
  type TurnProvenance,
} from '../runtime'
import type { LaunchSetting } from '../launch-settings'
import { sessionAccountFrom, type SessionAccount } from '../session-account'
import { sessionRefSchema, type SessionRef } from '../session-ref'
import { AsyncQueue } from '../internal/async-queue'
import type { ClaudeAuthTokenProviderAsync } from './auth'
import { providerSignInWords, rejectedCredentialCause } from './credential-rejection'
import { didNotAnswerInTime, withDeadline, withTimeout } from '../internal/bounded'
import { DeltaCoalescer } from '../internal/delta-coalescer'
import { endsOpenSubAgents, OpenSubAgents } from '../internal/open-sub-agents'
import { isProviderWork } from '../internal/provider-work'
import { SessionMachine } from '../internal/session-machine'
import { StallWatchdog } from '../internal/stall-watchdog'
import { claudeAutoMemoryDir } from './auto-memory'
import { localSettingsFilesOf } from './local-settings-location'
import type { KeptRuleLists } from './persisted-rules'
import { FileEdits } from './file-edits'
import { ClaudeMemoryStore } from './memory-store'
import { AnnouncedCli } from './provider-refusal'
import { ClaudeFinalAnswers } from './final-answers'
import { ClaudeContextWindow } from './context-window'
import {
  claudeConversationReset,
  refAfterReset,
  ClaudeLimitWatch,
  claudeSessionRef,
  normalizeMessage,
  readCommand,
} from './normalize'
import { ClaudeEndingWatch } from './turn-ending-watch'
import { decodeClaudeLimitFrame } from './limit-frame'
import { ToolAnswers, type ToolAnswer } from '../tool-answer'
import { ClaudeMessageReceipts } from './message-receipts'
import { boundCommands, type ProviderCommandAnswer } from '../provider-commands'
import { CLAUDE_COMMAND_PREFIX, claudeCompact } from './command-prefix'
import { BackgroundTasks } from './background-tasks'
import { SessionCrons } from './session-crons'
import { SchedulingCalls } from './scheduling-calls'
import { SubAgentTasks } from './sub-agent-tasks'
import { WorkflowTasks } from './workflow-tasks'
import { TodoPlan } from './todo-plan'
import type { ToolPermissionOptions } from './permission-offers'
import { errorMessage } from '../wire-values'

export function flagSettingsFor(
  providerHome: string,
  kept: KeptRuleLists,
  workFolders: readonly string[] = [],
): Settings {
  const permissions = flagPermissionsOf(kept, workFolders)
  return {
    autoMemoryDirectory: claudeAutoMemoryDir(providerHome),
    ...(permissions === null ? {} : { permissions }),
  }
}

function flagPermissionsOf(
  kept: KeptRuleLists,
  workFolders: readonly string[],
): NonNullable<Settings['permissions']> | null {
  if (workFolders.length > 0) return { ...kept, additionalDirectories: [...workFolders] }
  return Object.keys(kept).length === 0 ? null : { ...kept }
}

function sameFolders(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((folder, at) => folder === b[at])
}

const RESET_SOURCE = 'conversation_reset + system/init'

export interface ClaudeQuery extends AsyncIterable<SDKMessage>, ClaudeMcpQuery {
  reloadPlugins?(): Promise<unknown>
  interrupt(): Promise<unknown>

  close(): void

  return?(value?: unknown): Promise<unknown>

  supportedModels?(): Promise<ModelInfo[]>

  accountInfo?(): Promise<AccountInfo>

  initializationResult?(): Promise<{ commands: readonly unknown[] }>

  supportedCommands?(): Promise<readonly unknown[]>

  setModel?(model?: string): Promise<void>

  setPermissionMode?(mode: PermissionMode): Promise<void>

  applyFlagSettings?(settings: {
    effortLevel?: EffortLevel | null
    permissions?: Settings['permissions'] | null
  }): Promise<void>

  stopTask?(taskId: string): Promise<void>
}

const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const satisfies EffortLevel[]

type _ClaudeEffortsAreExhaustive =
  Exclude<EffortLevel, (typeof CLAUDE_EFFORTS)[number]> extends never
    ? true
    : ['missing effort levels', Exclude<EffortLevel, (typeof CLAUDE_EFFORTS)[number]>]
const claudeEffortsAreExhaustive: _ClaudeEffortsAreExhaustive = true
void claudeEffortsAreExhaustive

export function claudeEffort(value: string): EffortLevel | null {
  return (CLAUDE_EFFORTS as readonly string[]).includes(value) ? (value as EffortLevel) : null
}

export function permissionModeFor(planMode: boolean): PermissionMode {
  return planMode ? 'plan' : 'default'
}

const CLOSE_INTERRUPT_TIMEOUT_MS = 2000

const INTERRUPT_ACK_TIMEOUT_MS = 2000

export const CLOSE_EXIT_RECEIPT_TIMEOUT_MS = 5_000

const STDERR_CLAUSE_BYTES = 500

const STOPPED_INSTEAD_OF_ANSWERING: PermissionDecision = {
  outcome: 'deny',
  message: 'The person pressed Stop instead of answering this request.',
}

function claudeOriginOf(origin: TurnProvenance | undefined): SDKMessageOrigin | undefined {
  if (origin === undefined) return undefined
  switch (origin.kind) {
    case 'person':
      return { kind: 'human' }
    case 'peer':
      return {
        kind: 'peer',
        from: origin.from,
        ...(origin.name === undefined ? {} : { name: origin.name }),
      }
  }
}

export class ClaudeSessionHandle implements SessionHandle {
  private readonly provider = 'claude' as const
  private readonly eventQueue = new AsyncQueue<RuntimeEvent>()

  private readonly coalescer = new DeltaCoalescer((event) => this.deliver(event))
  private readonly machine = new SessionMachine((event) => this.emit(event))

  private readonly commandsWaitedOn = new Set<string>()

  private readonly requests: ClaudeRequests

  private readonly toolInventory: ClaudeToolInventory

  configurePluginRefresh(build: ManagedPluginMcpBuilder): void {
    this.toolInventory.configurePluginRefresh(build)
  }

  managedPluginHealth(
    servers: readonly ManagedPluginMcpServer[],
  ): Promise<readonly string[] | undefined> {
    return this.toolInventory.managedPluginHealth(servers)
  }

  refreshManagedPlugins(
    servers: readonly ManagedPluginMcpServer[],
    reconnect: readonly string[] = [],
  ): Promise<ManagedPluginRefreshResult | void> {
    return this.toolInventory.refreshManagedPlugins(servers, reconnect)
  }

  private query: ClaudeQuery | null = null

  private accountSaid: SessionAccount | null | undefined = undefined

  private child!: ClaudeChildWitness
  private _ref: SessionRef | null
  private currentStatus: SessionStatus = 'idle'
  private opening: 'started' | 'resumed' = 'started'

  private terminated = false

  private closing: Promise<void> | null = null

  private readonly _targetRef: SessionRef | null

  private sharedSkillsRoot?: string
  noteSharedSkills(root: string | undefined): void {
    this.sharedSkillsRoot = root
  }
  private withSharedSkills(folders: readonly string[]): readonly string[] {
    return this.sharedSkillsRoot ? [...new Set([...folders, this.sharedSkillsRoot])] : folders
  }
  private initRead = false

  private resetPending: { readonly from: string } | null = null

  private launch: {
    readonly sessionId: string
    readonly recorded: () => Promise<string | null>
  } | null = null

  private launchCredential: string | null = null

  private launchedOnAKey = false

  private _signInSuperseded = false

  constructor(
    private readonly input: AsyncQueue<SDKUserMessage>,
    private readonly cwd: string,
    private readonly rotation: number,
    targetRef?: SessionRef,

    approvalMode?: ApprovalMode,

    requestedEffort?: ReasoningEffort,

    seedModel?: string,

    seedPlanMode?: boolean,

    private readonly authTokenProviderAsync?: ClaudeAuthTokenProviderAsync,

    seedWorkFolders: readonly string[] = [],
    managedPluginMcp: readonly ManagedPluginMcpServer[] = [],
    managedPluginObserver?: ManagedPluginObserver,
    private readonly ownSignIn = false,
  ) {
    this._targetRef = targetRef ?? null
    this._ref = null
    this.approvals = new ApprovalModeSwitch(approvalMode)
    this.models = new NextTurnSetting<string | undefined>(seedModel)
    this.efforts = new NextTurnSetting<ReasoningEffort | undefined>(requestedEffort)
    this.plan = new NextTurnSetting<boolean>(seedPlanMode === true)
    this.folders = new NextTurnSetting<readonly string[]>([...seedWorkFolders])
    this.toolInventory = new ClaudeToolInventory(managedPluginMcp, managedPluginObserver, {
      query: () => this.query,
      isIdle: () => this.status() === 'idle',
      isShuttingDown: () => this.isShuttingDown,
      emit: (event) => this.emit(event),
    })
    this.requests = new ClaudeRequests(this.cwd, this.approvals, this.plan, {
      machine: this.machine,
      inventory: this.toolInventory,
      todoPlan: this.todoPlan,
      isShuttingDown: () => this.isShuttingDown,
      workFolders: () => this.folders.effective,
      alwaysRulesFile: () => this.alwaysRulesFile ?? undefined,
      emit: (event) => this.emit(event),
    })
  }

  private readonly models: NextTurnSetting<string | undefined>
  private readonly efforts: NextTurnSetting<ReasoningEffort | undefined>
  private readonly plan: NextTurnSetting<boolean>

  private readonly folders: NextTurnSetting<readonly string[]>

  private keptRules: KeptRuleLists = {}

  launchFlagSettings(providerHome: string, kept: KeptRuleLists): Settings {
    this.keptRules = kept
    return flagSettingsFor(providerHome, kept, this.withSharedSkills(this.folders.effective))
  }

  private alwaysRulesFile: string | null = null

  private localSettingsFiles: readonly string[] | null = null

  noteAlwaysRulesFile(): void {
    const { files } = localSettingsFilesOf(this.cwd)
    this.localSettingsFiles = files
    this.alwaysRulesFile = files[0] ?? null
  }

  launchLocalFiles(): readonly string[] {
    if (this.localSettingsFiles === null) this.noteAlwaysRulesFile()
    return this.localSettingsFiles ?? []
  }

  noteDeclaredToolset(toolset: AgentToolset | undefined): void {
    this.messageReceipts = toolset?.tools.some((tool) => tool.name === 'message_agent')
      ? new ClaudeMessageReceipts(qualifyWith(CLAUDE_TOOL_NAMING, toolset.server, 'message_agent'))
      : undefined
    this.toolInventory.noteDeclaredToolset(toolset)
  }

  private readonly approvals: ApprovalModeSwitch

  get approval(): ApprovalModeState {
    return { effective: this.approvals.effective, requested: this.approvals.requested }
  }

  get planning(): boolean {
    return this.plan.effective
  }

  get blanketGrants(): readonly string[] {
    return this.requests.blanketGrants
  }

  setApprovalMode(mode: ApprovalMode): Promise<void> {
    this.approvals.request(mode)
    return Promise.resolve()
  }

  get planNeedsGoAhead(): boolean {
    return false
  }

  get settings(): SessionSettingsState {
    return {
      model: { effective: this.models.effective, requested: this.models.requested },
      reasoningEffort: { effective: this.efforts.effective, requested: this.efforts.requested },
      planMode: { effective: this.plan.effective, requested: this.plan.requested },
    }
  }

  setModel(model: string | undefined): Promise<void> {
    if (this.isShuttingDown) {
      return Promise.reject(new Error('cannot change the model: this session is no longer active'))
    }
    if (!this.query?.setModel) {
      return Promise.reject(
        new Error('cannot change the model: the pinned SDK query exposes no setModel()'),
      )
    }
    this.models.request(model)
    return Promise.resolve()
  }

  setReasoningEffort(effort: ReasoningEffort | undefined): Promise<void> {
    if (this.isShuttingDown) {
      return Promise.reject(new Error('cannot change the effort: this session is no longer active'))
    }
    if (effort !== undefined && claudeEffort(effort) === null) {
      return Promise.reject(
        new Error(
          `this provider does not offer the reasoning effort "${effort}" — it takes ` +
            `${CLAUDE_EFFORTS.join(', ')}`,
        ),
      )
    }
    if (!this.query?.applyFlagSettings) {
      return Promise.reject(
        new Error('cannot change the effort: the pinned SDK query exposes no applyFlagSettings()'),
      )
    }
    this.efforts.request(effort)
    return Promise.resolve()
  }

  setPlanMode(on: boolean): Promise<void> {
    if (this.isShuttingDown) {
      return Promise.reject(new Error('cannot change plan mode: this session is no longer active'))
    }
    if (!on) {
      return Promise.reject(
        new Error(
          "cannot stop planning from here: this provider's plan mode ends when you answer its own " +
            'plan-approval request, not by a client-side switch',
        ),
      )
    }
    if (this.plan.requested) {
      return Promise.reject(new Error('cannot start plan mode: this session is already planning'))
    }
    if (!this.query?.setPermissionMode) {
      return Promise.reject(
        new Error('cannot start plan mode: the pinned SDK query exposes no setPermissionMode()'),
      )
    }
    this.plan.request(true)
    return Promise.resolve()
  }

  get workFolders(): {
    readonly effective: readonly string[]
    readonly requested: readonly string[]
  } {
    return { effective: this.folders.effective, requested: this.folders.requested }
  }

  setWorkFolders(folders: readonly string[]): void {
    this.folders.request([...folders])
  }

  private _agentInfo: AgentInfo | undefined

  private effortReported: { level: string; model: string; asked: string | undefined } | undefined

  get agentInfo(): AgentInfo | undefined {
    return this._agentInfo
  }

  launchSettings: readonly LaunchSetting[] | undefined

  get ref(): SessionRef | null {
    return this._ref
  }

  holdLaunchRef(sessionId: string, recorded: () => Promise<string | null>): void {
    this.launch = { sessionId, recorded }
  }

  private ultracodeAsked = false

  askedForUltracode(): void {
    this.ultracodeAsked = true
  }

  get launchedAs(): string | null {
    return this.launch?.sessionId ?? null
  }

  private async launchRefIfRecorded(): Promise<SessionRef | null> {
    if (this.launch === null) return null
    try {
      const cwd = await this.launch.recorded()
      if (cwd === null) return null
      return { provider: 'claude', sessionId: this.launch.sessionId, cwd, rotation: 0 }
    } catch {
      return null
    }
  }

  private get isShuttingDown(): boolean {
    return this.machine.isTerminal || this.machine.state === 'closing'
  }

  attachQuery(query: ClaudeQuery, child: ClaudeChildWitness): void {
    this.query = query
    this.child = child

    void this.publishCommands(query)
    void this.learnTheAccount(query)
  }

  private async learnTheAccount(query: ClaudeQuery): Promise<void> {
    this.accountSaid = undefined
    if (!query.accountInfo) {
      this.accountSaid = null
      return
    }
    let said: SessionAccount | null = null
    try {
      const info = await query.accountInfo()
      said = sessionAccountFrom({ email: info.email, organization: info.organization })
    } catch {
      // Do not expose an account-read failure that might identify the account.
    }
    if (this.query === query) this.accountSaid = said
  }

  account(): SessionAccount | null | undefined {
    return this.accountSaid
  }

  private async publishCommands(query: ClaudeQuery): Promise<void> {
    if (!query.initializationResult) return
    try {
      const result = await query.initializationResult()
      const { commands, dropped } = boundCommands(result.commands.map(readCommand))
      this.emit({
        type: 'provider_commands',
        commands,
        prefix: CLAUDE_COMMAND_PREFIX,
        ...(dropped > 0 ? { dropped } : {}),
        source: 'initializationResult',
      })
    } catch {
      // An unavailable inventory remains unreported rather than inventing provider data.
    }
  }

  async providerCommands(): Promise<ProviderCommandAnswer> {
    const query = this.query
    if (query?.supportedCommands === undefined) {
      throw new Error('this Claude query cannot say which commands it answers to')
    }
    const rows = await query.supportedCommands()
    const { commands, dropped } = boundCommands(rows.map(readCommand))
    this.emit({
      type: 'provider_commands',
      commands,
      prefix: CLAUDE_COMMAND_PREFIX,
      ...(dropped > 0 ? { dropped } : {}),
      source: 'supportedCommands',
    })
    return { commands, prefix: CLAUDE_COMMAND_PREFIX, ...(dropped > 0 ? { dropped } : {}) }
  }

  get providerPid(): number | undefined {
    return this.child.pid
  }

  awaitProcessExit(): Promise<void> {
    return this.child.quiesced
  }

  begin(opening: 'started' | 'resumed'): void {
    this.opening = opening
    this.machine.markStarting()
    void this.runLoop()
  }

  private noteTheCommandsWaitedOn(event: RuntimeEvent): void {
    if (
      event.type === 'tool_call' &&
      event.name === 'Bash' &&
      event.parentToolCallId === undefined
    ) {
      this.commandsWaitedOn.add(event.id)
    }
    if (event.type === 'tool_result') this.commandsWaitedOn.delete(event.id)

    if (event.type === 'turn') this.commandsWaitedOn.clear()
  }

  private emit(event: RuntimeEvent): void {
    if (this.terminated) return
    this.noteTheCommandsWaitedOn(event)

    this.coalescer.feed(this.ownSignIn ? providerSignInWords(event) : event)
  }

  noteSessionCrons(raw: unknown, source: string): void {
    const event = this.sessionCrons.observe(raw, source)
    if (event) this.emit(event)
  }

  noteSchedulingCall(input: unknown): void {
    try {
      this.schedulingCalls.called(input)
    } catch {
      // Scheduling observations must not break tool calls.
    }
  }

  noteSchedulingAnswer(input: unknown): void {
    try {
      const event = this.schedulingCalls.answered(input)
      if (event !== undefined) this.emit(event)
    } catch {
      // Unreadable scheduling receipts must not break tool calls.
    }
  }

  noteReportedEffort(level: string): void {
    const model = this._agentInfo?.model
    if (model === undefined) return
    this.effortReported = { level, model, asked: this.efforts.effective }
    this._agentInfo = { model, reasoningEffort: level, reasoningEffortReported: true }
  }

  private readonly stallWatchdog = new StallWatchdog((idleMs, afterReasoning) =>
    this.reportStall(idleMs, afterReasoning),
  )

  private readonly todoPlan = new TodoPlan()

  private sentForTheTurn: { readonly turnId: number; readonly uuid: string } | null = null
  private readonly limits = new ClaudeLimitWatch()

  private readonly endings = new ClaudeEndingWatch()

  private readonly subAgentTasks = new SubAgentTasks()

  private readonly fileEdits = new FileEdits()

  private readonly workflowTasks = new WorkflowTasks()

  private readonly backgroundTasks = new BackgroundTasks()

  private readonly memoryStore = new ClaudeMemoryStore()

  private readonly toolAnswers = new ToolAnswers()
  private messageReceipts: ClaudeMessageReceipts | undefined

  private readonly announced = new AnnouncedCli()
  private readonly finalAnswers = new ClaudeFinalAnswers()
  private readonly contextWindow = new ClaudeContextWindow()

  private readonly sessionCrons = new SessionCrons()

  private readonly schedulingCalls = new SchedulingCalls()

  private readonly openSubAgents = new OpenSubAgents()
  private readonly reportStall = StallWatchdog.reporterFor(
    this.machine,
    () => this.terminated,
    () => this.currentStatus,
    (event) => this.emit(event),
  )

  private deliver(event: RuntimeEvent): void {
    this.stallWatchdog.progress(event, this.machine.hasProviderWork)

    if (isProviderWork(event)) this.machine.noteProviderWork(event.type)
    if (event.type === 'status') this.currentStatus = event.state
    if (event.type === 'session' && event.state !== 'ended') this._ref = event.ref

    if (event.type === 'conversation_reset') this._ref = event.ref

    if (endsOpenSubAgents(event)) {
      for (const closing of this.openSubAgents.closeAll(event)) this.eventQueue.push(closing)
    }
    this.openSubAgents.note(event)

    if (event.type === 'turn') this.requests.retireSettled()
    this.eventQueue.push(event)
  }

  private async runLoop(): Promise<void> {
    if (!this.query) return
    try {
      for await (const message of this.query) {
        if (this.terminated) break
        this.endings.observe(message, this.machine)
        let fatalReported = false

        let loginRefused = false
        const limitFrame = decodeClaudeLimitFrame(message)
        for (const said of normalizeMessage(
          message,
          this.subAgentTasks,
          this.fileEdits,
          this.workflowTasks,
          this.backgroundTasks,
          this.memoryStore,
          this.toolAnswers,
          this.announced,
          this.messageReceipts,
          this.finalAnswers,
          this.contextWindow,
          limitFrame,
        )) {
          const classified =
            said.type === 'error' && said.cause === 'auth_stale'
              ? {
                  ...said,
                  cause: await rejectedCredentialCause(
                    this.launchedOnAKey,
                    this.launchCredential,
                    this.authTokenProviderAsync,
                  ),
                }
              : said
          if (this.terminated) return
          const event =
            classified.type === 'error' &&
            (classified.cause === 'auth_stale' ||
              classified.cause === 'auth' ||
              classified.billingRefused === true) &&
            this.launchedOnAKey
              ? { ...classified, onAKey: true as const }
              : classified
          this.emit(event)

          if (event.type === 'error' && event.fatal) {
            fatalReported = true
            if (event.cause === 'auth_stale' || event.cause === 'auth') loginRefused = true
          }
        }

        if (fatalReported) {
          this.finishAfterReportedFatal(loginRefused)
          return
        }

        for (const event of this.todoPlan.observe(message)) this.emit(event)

        if (message.type === 'system' && message.subtype === 'init' && message.model) {
          const asked = this.efforts.effective
          const reported = this.effortReported
          this._agentInfo =
            reported !== undefined && reported.model === message.model && reported.asked === asked
              ? {
                  model: message.model,
                  reasoningEffort: reported.level,
                  reasoningEffortReported: true,
                }
              : {
                  model: message.model,
                  ...(asked ? { reasoningEffort: asked, reasoningEffortReported: false } : {}),
                }
        }

        if (message.type === 'system' && message.subtype === 'init') {
          this.toolInventory.publish(message)
        }
        const candidate = claudeSessionRef(message, this.cwd, this.rotation)

        if (candidate && !this.initRead) {
          this.initRead = true

          const rawInitCwd =
            message.type === 'system' && message.subtype === 'init' ? message.cwd : ''

          const afterTheirReset =
            this.opening === 'resumed' &&
            this._targetRef !== null &&
            this.resetPending?.from === this._targetRef.sessionId
          this.resetPending = null
          const validated = this.validateInitRef(candidate, rawInitCwd, afterTheirReset)
          if (!validated) return
          if (afterTheirReset && validated.sessionId !== this._targetRef?.sessionId) {
            this.machine.sessionStarted(
              { ...validated, sessionId: this._targetRef?.sessionId ?? validated.sessionId },
              this.opening,
            )
            this.emit({ type: 'conversation_reset', ref: validated, source: RESET_SOURCE })
          } else {
            this.machine.sessionStarted(validated, this.opening)
          }
        } else if (candidate && this.resetPending !== null) {
          this.resetPending = null
          const moved = refAfterReset(this._ref, candidate.sessionId)
          if (moved) this.emit({ type: 'conversation_reset', ref: moved, source: RESET_SOURCE })
        }

        const reset = claudeConversationReset(message)
        if (reset) this.resetPending = reset

        this.limits.observe(message, limitFrame)

        // A turn refused because its account can't pay, or blocked, says so on its ending.
        const openTurn = this.machine.openTurnId
        const outcome = this.endings.outcomeOf(message, openTurn)
        if (outcome) {
          const limit = this.limits.turnEnded(outcome.outcome, Date.now())
          const said = this.endings.said(outcome.outcome, openTurn, this.launchedOnAKey)
          const consumed = this.machine.completeTurn(
            outcome.outcome,
            outcome.message,
            limit,
            this.resultIsTheTurns(message) ? 'the-open-turn' : 'not-the-open-turn',
            said,
          )
          this.endings.settled(consumed, this.machine.openTurnId)
        }
      }

      if (!this.machine.isTerminal && this.closing === null) {
        this.finishUnexpected(`the provider stream ended unexpectedly${this.stderrClause()}`)
      }
    } catch (error) {
      if (!this.machine.isTerminal && this.closing === null)
        this.finishUnexpected(`${errorMessage(error)}${this.stderrClause()}`)
    }
  }

  private stderrClause(): string {
    try {
      const tail = this.child.stderrTail.trim()
      return tail === '' ? '' : `. stderr: ${tail.slice(-STDERR_CLAUSE_BYTES)}`
    } catch {
      return ''
    }
  }

  private resultIsTheTurns(message: SDKMessage): boolean {
    const sent = this.sentForTheTurn
    if (sent === null || sent.turnId !== this.machine.activeTurnId) return false
    const said = message as { user_message_uuid?: unknown; user_message_uuids?: unknown }
    return (
      said.user_message_uuid === sent.uuid ||
      (Array.isArray(said.user_message_uuids) && said.user_message_uuids.includes(sent.uuid))
    )
  }

  private finishUnexpected(reason: string, endedByThisAdapter = false): void {
    this.requests.settle()
    this.machine.fatalError(reason, endedByThisAdapter)
    this.releaseProvider()
  }

  private finishAfterReportedFatal(loginRefused: boolean): void {
    this.requests.settle()
    this.machine.fatalAfterReportedError(
      loginRefused ? { loginRefused: true, ...(this.launchedOnAKey ? { onAKey: true } : {}) } : {},
    )
    this.releaseProvider()
  }

  private releaseProvider(): void {
    this.detachQuery()
    this.input.close()
    this.terminated = true
    this.eventQueue.close()
  }

  private detachQuery(): void {
    this.messageReceipts?.close()
    if (this.query) {
      try {
        this.query.close()
      } catch {
        // Detach failure must not prevent session cleanup.
      }
    }
  }

  private async detachQueryAwaitingExit(): Promise<void> {
    const query = this.query
    this.detachQuery()
    await finishClaudeChild(query, this.child, CLOSE_EXIT_RECEIPT_TIMEOUT_MS)
  }

  private validateInitRef(
    candidate: SessionRef,
    rawInitCwd: string,

    afterTheirReset = false,
  ): SessionRef | null {
    const parsed = sessionRefSchema.safeParse(candidate)
    if (!parsed.success) {
      this.failResume(`malformed session init: empty or invalid session id`)
      return null
    }
    if (this.opening === 'resumed' && this._targetRef) {
      const sameConversation = afterTheirReset || candidate.sessionId === this._targetRef.sessionId
      if (!sameConversation || rawInitCwd !== this._targetRef.cwd) {
        this.failResume(
          `resume mismatch: expected ${this._targetRef.sessionId}@${this._targetRef.cwd}, ` +
            `got ${candidate.sessionId}@${rawInitCwd || '(empty cwd)'}`,
        )
        return null
      }
    }
    return parsed.data
  }

  private failResume(reason: string): void {
    if (this.query) {
      try {
        this.query.close()
      } catch {
        // Detach failure must not replace the resume error.
      }
    }
    this.input.close()
    this.finishUnexpected(reason, true)
  }

  events(): AsyncIterable<RuntimeEvent> {
    return this.eventQueue
  }

  status(): SessionStatus {
    return this.currentStatus
  }

  isRetiring(): boolean {
    return this.machine.state === 'closing'
  }

  toolAnswer(toolCallId: string): ToolAnswer | null {
    return this.toolAnswers.read(toolCallId)
  }

  waitForAPerson(): () => void {
    this.machine.beginWait()
    let held = true
    return (): void => {
      if (!held) return
      held = false
      this.machine.endWait()
    }
  }

  noteLaunchCredential(token: string): void {
    this.launchCredential = token
  }

  noteLaunchedOnAKey(): void {
    this.launchedOnAKey = true
  }

  signInTag(): string | null {
    return null
  }

  async checkSignIn(): Promise<boolean> {
    if (this._signInSuperseded) return true
    if (this.launchCredential === null || !this.authTokenProviderAsync) return false

    const current = await this.authTokenProviderAsync()
    if (current === null) return false
    if (current === this.launchCredential) return false
    this._signInSuperseded = true
    return true
  }

  get signInSuperseded(): boolean {
    return this._signInSuperseded
  }

  readonly compact = (instructions?: string) => claudeCompact(this, instructions)
  async send(text: string, origin?: TurnProvenance, onInputAccepted?: () => void): Promise<void> {
    const turnId = this.machine.beginTurn()

    if (turnId === null) throw this.machine.refusedTurn()

    const modeBefore = this.approvals.effective
    this.approvals.adopt()
    try {
      await this.applyPendingSettings()
    } catch (error) {
      this.approvals.rollback(modeBefore)
      throw error
    }

    if (this.terminated || this.machine.activeTurnId !== turnId) {
      throw new Error('the turn was stopped before its message could be sent')
    }

    const stamped = claudeOriginOf(origin)

    const uuid = randomUUID()
    this.sentForTheTurn = { turnId, uuid }
    this.input.push({
      type: 'user',
      message: { role: 'user', content: text },
      parent_tool_use_id: null,
      uuid,
      ...(stamped === undefined ? {} : { origin: stamped }),
    })
    onInputAccepted?.()
  }

  /**
   * Apply the queued settings, awaiting each acknowledgement with no clock (card 197): a slow PC must
   * not lose a model or effort change. When the CLI exits, the SDK rejects every pending request
   * (measured). A silent CLI shows as a stalled turn (`StallWatchdog`); closing the session ends it.
   */
  private async applyPendingSettings(): Promise<void> {
    const turnId = this.machine.activeTurnId
    try {
      if (this.sharedSkillsRoot) {
        // No clock (card 197): a slow reload is waited for, and the SDK rejects it if the CLI exits.
        await this.query?.reloadPlugins?.()
      }

      // Each setting adopts the value it sent: a choice made while Claude acknowledges stays pending.
      if (this.models.pending) {
        const model = this.models.requested
        await this.query?.setModel?.(model)
        this.models.adoptSent(model)
        this.contextWindow.selectModel(this.models.effective)
      }
      if (this.efforts.pending) {
        const wanted = this.efforts.requested

        await this.query?.applyFlagSettings?.({
          effortLevel: wanted === undefined ? null : claudeEffort(wanted),
          ...(this.ultracodeAsked ? { ultracode: true } : {}),
        })
        this.efforts.adoptSent(wanted)
      }
      if (this.folders.pending) {
        const next = this.folders.requested

        if (!sameFolders(next, this.folders.effective)) {
          if (!this.query?.applyFlagSettings) {
            throw new Error(
              'cannot change the work folders: the pinned SDK query exposes no applyFlagSettings()',
            )
          }

          await this.query.applyFlagSettings({
            permissions: flagPermissionsOf(this.keptRules, this.withSharedSkills(next)),
          })
        }
        this.folders.adoptSent(next)
      }
      if (this.plan.pending) {
        const phase = this.plan.requested
        await this.query?.setPermissionMode?.(permissionModeFor(phase))
        this.plan.adoptSent(phase)
      }
    } catch (error) {
      if (this.machine.activeTurnId === turnId)
        this.machine.failTurn(`could not apply the queued settings: ${errorMessage(error)}`, {
          neverSent: true,
        })
      throw error
    }
  }

  respondPermission(id: string, decision: PermissionDecision): Promise<void> {
    return this.requests.respondPermission(id, decision)
  }

  respondUserInput(id: string, response: UserInputResponse): Promise<void> {
    return this.requests.respondUserInput(id, response)
  }

  async interrupt(): Promise<void> {
    if (this.machine.isTerminal || !this.query) return
    if (!this.machine.hasProviderWork && this.machine.waiting === 0) return
    this.machine.requestInterrupt()

    const running = [...this.commandsWaitedOn].filter(
      (id) => !this.requests.isPermissionPending(id),
    )
    if (running.length > 0) {
      this.machine.noteWhatTheStopEnded(this.machine.openTurnId ?? 'the-burst', running)
    }

    this.requests.settle(STOPPED_INSTEAD_OF_ANSWERING)
    let unanswered = false
    try {
      await withDeadline(
        Promise.resolve(this.query.interrupt()),
        INTERRUPT_ACK_TIMEOUT_MS,
        'claude interrupt',
      )
    } catch (error) {
      // A refused interrupt must not block recovery.
      unanswered = didNotAnswerInTime(error)
    }

    // Only the work this Stop was asked of: if that ended on its own meanwhile, the next runs on.
    if (!this.machine.isTerminal && this.machine.stopAskedOfTheOpenWork) this.machine.forceEnd()
    // A CLI that does not answer a Stop is blocked (on Windows, by a command it cannot end): retire
    // it, as a plugin reload that timed out does, so the next message starts a fresh one.
    if (unanswered) void this.close().catch(() => {})
  }

  async stopBackgroundWork(id: string): Promise<boolean> {
    if (this.isShuttingDown || !this.query?.stopTask) return false
    await this.query.stopTask(id)
    return true
  }

  close(reason?: 'app-quit'): Promise<void> {
    return (this.closing ??= this.doClose(reason === 'app-quit' && process.platform === 'win32'))
  }

  private async doClose(stopBackgroundCommands: boolean): Promise<void> {
    if (!this.machine.beginClose()) {
      await this.detachQueryAwaitingExit()
      this.input.close()
      this.terminated = true
      this.eventQueue.close()
      return
    }
    this.requests.settle()

    const hadTurn = this.machine.hasProviderWork
    const query = this.query
    const stopTask = stopBackgroundCommands ? query?.stopTask?.bind(query) : undefined
    // Windows has no Claude process group to reap after the CLI exits. Give its own
    // Stop requests the same deadline as the foreground interrupt, while the query is live.
    const stops = stopTask
      ? this.backgroundTasks
          .snapshot()
          .filter(({ run }) => run?.kind === 'command')
          .map(async ({ id }) => stopTask(id))
      : []
    if (hadTurn) {
      this.machine.requestInterrupt()
      if (query) stops.push(Promise.resolve(query.interrupt()).then(() => undefined))
    }
    if (stops.length > 0) {
      await withTimeout(Promise.allSettled(stops), CLOSE_INTERRUPT_TIMEOUT_MS)
    }
    if (hadTurn) this.machine.forceEnd()

    await this.detachQueryAwaitingExit()
    this.input.close()

    this._ref ??= await this.launchRefIfRecorded()
    this.machine.closeSession(this._ref)
    this.terminated = true
    this.eventQueue.close()
  }

  handleCanUseTool(
    toolName: string,
    input: Record<string, unknown>,
    options: ToolPermissionOptions,
  ): Promise<PermissionResult> {
    return this.requests.handleCanUseTool(toolName, input, options)
  }

  handleElicitation(
    request: ElicitationRequest,
    signal: AbortSignal,
    requestId: string,
  ): Promise<ElicitationResult> {
    return this.requests.handleElicitation(request, signal, requestId)
  }
}
