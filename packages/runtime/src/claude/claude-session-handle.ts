import type { ManagedPluginMcpServer } from '../managed-plugin-mcp'
import type { ManagedPluginObserver } from '../managed-plugin-observation'
import { randomUUID } from 'node:crypto'
import { qualifyWith } from '../tool-inventory'
import { CLAUDE_TOOL_NAMING } from './tool-naming'
import type { AgentToolset } from '../agent-tools'
import type {
  AccountInfo,
  ElicitationRequest,
  ElicitationResult,
  ModelInfo,
  PermissionResult,
  SDKMessage,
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
import { ClaudeSessionSettings, type ClaudeSettingsQuery } from './claude-session-settings'
import { ApprovalModeSwitch, type ApprovalModeState } from '../approval-mode'
import type { RuntimeEvent } from '../events'
import type { PermissionDecision, UserInputResponse } from '../permission'
import {
  type AgentInfo,
  type ApprovalMode,
  type ReasoningEffort,
  type SessionHandle,
  type ManagedPluginRefreshResult,
  type SessionSettingsState,
  StartFailed,
  type TurnProvenance,
} from '../runtime'
import type { LaunchSetting } from '../launch-settings'
import { sessionAccountFrom, type SessionAccount } from '../session-account'
import { sessionRefSchema, type SessionRef } from '../session-ref'
import { AsyncQueue } from '../internal/async-queue'
import { sameFolder } from '../internal/real-path'
import type { ClaudeAuthTokenProviderAsync } from './auth'
import type { ClaudeStart } from './start'
import { providerSignInWords, rejectedCredentialCause, storedLogin } from './credential-rejection'
import { didNotAnswerInTime, withDeadline, withTimeout } from '../internal/bounded'
import { DeltaCoalescer } from '../internal/delta-coalescer'
import { endsOpenSubAgents, OpenSubAgents } from '../internal/open-sub-agents'
import { SessionMachine } from '../internal/session-machine'
import { StallWatchdog } from '../internal/stall-watchdog'
import type { KeptRuleLists } from './persisted-rules'
import { FileEdits } from './file-edits'
import { filesToAskFor, type ClaudeReadingQuery } from './handed-files'
import { onlyRenewedHere } from './login-renewal'
import { ClaudeMemoryStore } from './memory-store'
import { claudeOriginOf } from './message-origin'
import { refusesTheModel } from './assistant-error'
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

const RESET_SOURCE = 'conversation_reset + system/init'

export interface ClaudeQuery
  extends AsyncIterable<SDKMessage>, ClaudeMcpQuery, ClaudeSettingsQuery, ClaudeReadingQuery {
  interrupt(): Promise<unknown>

  close(): void

  return?(value?: unknown): Promise<unknown>

  supportedModels?(): Promise<ModelInfo[]>

  accountInfo?(): Promise<AccountInfo>

  initializationResult?(): Promise<{ commands: readonly unknown[] }>

  supportedCommands?(): Promise<readonly unknown[]>

  stopTask?(taskId: string): Promise<void>
}

const CLOSE_INTERRUPT_TIMEOUT_MS = 2000

const INTERRUPT_ACK_TIMEOUT_MS = 2000

export const CLOSE_EXIT_RECEIPT_TIMEOUT_MS = 5_000

const STDERR_CLAUSE_BYTES = 500

const STOPPED_INSTEAD_OF_ANSWERING: PermissionDecision = {
  outcome: 'deny',
  message: 'The person pressed Stop instead of answering this request.',
}

export class ClaudeSessionHandle implements SessionHandle {
  private readonly eventQueue = new AsyncQueue<RuntimeEvent>()

  private readonly coalescer = new DeltaCoalescer((event) => this.deliver(event))
  private readonly machine = new SessionMachine((event) => this.emit(event))

  private readonly commandsWaitedOn = new Set<string>()

  private readonly turnSettings: ClaudeSessionSettings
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

  /** The rules Claude has, from its launch and from what a person allowed since. */
  private readonly allowRules = new Set<string>()

  private accountSaid: SessionAccount | null | undefined = undefined

  private child!: ClaudeChildWitness
  private opening: 'started' | 'resumed' = 'started'

  private terminated = false

  private closing: Promise<void> | null = null

  private readonly _targetRef: SessionRef | null

  noteSharedSkills(root: string | undefined): void {
    this.turnSettings.noteSharedSkills(root)
  }

  private initRead = false
  /** It gave a result, so it ran, whatever ended it next. */
  private answered = false

  private resetPending: { readonly from: string } | null = null

  private launch: {
    readonly sessionId: string
    readonly recorded: () => Promise<string | null>
  } | null = null

  private launchCredential: string | null = null

  private launchedOnAKey = false
  /** Claude says at its start that it runs on a key it found itself, not on an account. */
  private onItsOwnKey = false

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
    /** The Keychain's login read once, with whether its access token has ended. */
    private readonly loginNow?: ClaudeStart['loginNow'],
  ) {
    this._targetRef = targetRef ?? null
    this.approvals = new ApprovalModeSwitch(approvalMode)
    this.turnSettings = new ClaudeSessionSettings(
      this.cwd,
      seedModel,
      requestedEffort,
      seedPlanMode,
      seedWorkFolders,
      {
        query: () => this.query,
        isShuttingDown: () => this.isShuttingDown,
        selectContextModel: (model) => this.contextWindow.selectModel(model),
      },
    )
    this.toolInventory = new ClaudeToolInventory(managedPluginMcp, managedPluginObserver, {
      query: () => this.query,
      isIdle: () => this.status() === 'idle',
      isShuttingDown: () => this.isShuttingDown,
      emit: (event) => this.emit(event),
    })
    this.requests = new ClaudeRequests(this.cwd, this.approvals, this.turnSettings, {
      machine: this.machine,
      inventory: this.toolInventory,
      todoPlan: this.todoPlan,
      filesToAskFor: (input) => this.filesToAskFor(input),
      allowRules: this.allowRules,
      isShuttingDown: () => this.isShuttingDown,
      emit: (event) => this.emit(event),
    })
  }

  launchFlagSettings(
    providerHome: string,
    kept: KeptRuleLists,
    reading: readonly string[],
  ): Settings {
    const settings = this.turnSettings.launchFlagSettings(providerHome, kept, reading)
    for (const rule of settings.permissions?.allow ?? []) this.allowRules.add(rule)
    return settings
  }

  noteAlwaysRulesFile(agentFolder?: string): void {
    this.turnSettings.noteAlwaysRulesFile(agentFolder)
  }

  launchLocalFiles(): readonly string[] {
    return this.turnSettings.launchLocalFiles()
  }

  noteDeclaredToolset(toolset: AgentToolset | undefined): void {
    this.messageReceipts = toolset?.tools.some((tool) => tool.name === 'message_agent')
      ? new ClaudeMessageReceipts(qualifyWith(CLAUDE_TOOL_NAMING, toolset.server, 'message_agent'))
      : undefined
    this.toolInventory.noteDeclaredToolset(toolset)
  }

  /** Whether a qualified tool name is one of the toolset this app declared to the session. */
  isThisAppsTool(toolName: string): boolean {
    return this.toolInventory.isThisAppsTool(toolName)
  }

  filesToAskFor(input: Record<string, unknown>): Promise<string[]> {
    return filesToAskFor(input, this.cwd, this.allowRules, this.query)
  }

  private readonly approvals: ApprovalModeSwitch

  get approval(): ApprovalModeState {
    return { effective: this.approvals.effective, requested: this.approvals.requested }
  }

  get planning(): boolean {
    return this.turnSettings.planning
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
    return this.turnSettings.settings
  }

  setModel(model: string | undefined): Promise<void> {
    return this.turnSettings.setModel(model)
  }

  setReasoningEffort(effort: ReasoningEffort | undefined): Promise<void> {
    return this.turnSettings.setReasoningEffort(effort)
  }

  setPlanMode(on: boolean): Promise<void> {
    return this.turnSettings.setPlanMode(on)
  }

  get workFolders(): ClaudeSessionSettings['workFolders'] {
    return this.turnSettings.workFolders
  }

  setWorkFolders(folders: readonly string[]): void {
    this.turnSettings.setWorkFolders(folders)
  }

  get agentInfo(): AgentInfo | undefined {
    return this.turnSettings.agentInfo
  }

  launchSettings: readonly LaunchSetting[] | undefined

  get ref(): SessionRef | null {
    return this.machine.deliveredRef
  }

  holdLaunchRef(sessionId: string, recorded: () => Promise<string | null>): void {
    this.launch = { sessionId, recorded }
  }

  askedForUltracode(): void {
    this.turnSettings.askedForUltracode()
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

  /** Settles once the provider's stream has ended and what that means has been said. */
  private reading: Promise<void> = Promise.resolve()

  begin(opening: 'started' | 'resumed'): void {
    this.opening = opening
    this.machine.markStarting()
    this.reading = this.runLoop()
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

    this.coalescer.feed(this.ownSignIn ? providerSignInWords(event, this.onItsOwnKey) : event)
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
    this.turnSettings.noteReportedEffort(level)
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
    () => this.machine.deliveredStatus,
    (event) => this.emit(event),
  )

  private deliver(event: RuntimeEvent): void {
    this.machine.noteDelivered(event, this.stallWatchdog)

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
        if (message.type === 'result') this.answered = true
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
          this.endings.noted(message, event)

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
          this.turnSettings.noteReportedModel(message.model)
        }

        if (message.type === 'system' && message.subtype === 'init') {
          this.onItsOwnKey = message.apiKeySource !== 'none'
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
          const moved = refAfterReset(this.machine.deliveredRef, candidate.sessionId)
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
          const why = this.endings.whyItFailed(outcome.outcome)
          const said = this.endings.said(outcome.outcome, openTurn, this.launchedOnAKey)
          const consumed = this.machine.completeTurn(
            outcome.outcome,
            outcome.message,
            limit,
            this.whoseResult(message),
            said,
            // Told to whoever gave the work. A usage limit, a bill and a block have words of their own.
            why ??
              (outcome.message && !limit && !said.billingRefused && !said.blocked
                ? { message: outcome.message.replace(/^turn failed: /, '') }
                : undefined),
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

  /**
   * Which turn a `result` ends. It names the message it answers, and one that names no message of
   * the open turn is not its ending. {@link mayBeTheTurnsUnnamed} leaves an older Claude Code's to
   * the session machine, as for a provider that cannot say.
   */
  private whoseResult(message: SDKMessage): 'the-open-turn' | 'not-the-open-turn' | undefined {
    if (this.resultIsTheTurns(message)) return 'the-open-turn'
    return this.mayBeTheTurnsUnnamed(message) ? undefined : 'not-the-open-turn'
  }

  /**
   * Before 2.1.265 Claude Code leaves some of our results unnamed. A result of a loop it ran by
   * itself says where it came from (`origin`); ours say nothing, or what this app sends.
   */
  private mayBeTheTurnsUnnamed(message: SDKMessage): boolean {
    const sent = this.sentForTheTurn
    if (sent === null || sent.turnId !== this.machine.activeTurnId) return false
    if (message.type !== 'result' || !this.announced.isBefore(265)) return false
    if ('user_message_uuid' in message || 'user_message_uuids' in message) return false
    const origin = message.origin?.kind
    return origin === undefined || origin === 'human' || origin === 'peer'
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

  /** Claude has neither opened its conversation nor given a result that says why not. */
  private get neverBegan(): boolean {
    return !this.initRead && !this.answered
  }

  private finishUnexpected(reason: string, endedByThisAdapter = false): void {
    this.requests.settle()
    const { printed } = this.child
    this.machine.fatalError(
      reason,
      endedByThisAdapter,
      this.neverBegan && !endedByThisAdapter
        ? { ...(printed === undefined ? {} : { printed }) }
        : undefined,
    )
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
      // Claude reports its folder resolved, which differs once a link has taken the folder's place.
      if (!sameConversation || !sameFolder(this._targetRef.cwd, rawInitCwd)) {
        this.failResume(
          `resume mismatch: expected ${this._targetRef.sessionId}@${this._targetRef.cwd}, ` +
            `got ${candidate.sessionId}@${rawInitCwd || '(empty cwd)'}`,
        )
        return null
      }
      // The conversation keeps the folder as it was written.
      return { ...parsed.data, cwd: this._targetRef.cwd }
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
    return this.machine.deliveredStatus
  }

  isRetiring(): boolean {
    return this.machine.state === 'closing'
  }

  toolAnswer(toolCallId: string): ToolAnswer | null {
    return this.toolAnswers.read(toolCallId)
  }

  waitForAPerson(): () => void {
    return this.machine.holdWait()
  }

  noteLaunchCredential(token: string): void {
    this.launchCredential = token
  }

  noteLaunchedOnAKey(): void {
    this.launchedOnAKey = true
  }

  signInIsTheSameAccount = () => onlyRenewedHere(this.launchCredential, this.authTokenProviderAsync)

  signInTag(): string | null {
    return null
  }

  /** What {@link storedLogin} says, kept once the login was replaced. */
  async checkSignIn(): Promise<boolean | 'ended'> {
    if (this._signInSuperseded) return true
    const now = await storedLogin(this.launchCredential, this.authTokenProviderAsync, this.loginNow)
    if (now === true) this._signInSuperseded = true
    return now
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
      const applyingTurnId = this.machine.activeTurnId
      await this.turnSettings.applyPendingSettings((error) => {
        const message = errorMessage(error)
        // A program that ended before it began says so itself, once.
        if (this.neverBegan && this.child.ended) return
        if (this.machine.activeTurnId === applyingTurnId)
          this.machine.failTurn(`could not apply the queued settings: ${message}`, {
            neverSent: true,
            refusedOver: refusesTheModel(message) ? 'model' : undefined,
            providerFailure: { message },
          })
      })
    } catch (error) {
      this.approvals.rollback(modeBefore)
      if (!this.neverBegan || !this.child.ended) throw error
      // The conversation says it first, then whoever sent the message hears it.
      await this.reading
      const { printed } = this.child
      throw new StartFailed(errorMessage(error), { cause: error, printed, programEnded: true })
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

  close(reason?: Parameters<SessionHandle['close']>[0]): Promise<void> {
    const stopCommands =
      process.platform === 'win32' && (reason === 'app-quit' || reason === 'conversation-close')
    return (this.closing ??= this.doClose(stopCommands))
  }

  private async doClose(stopCommands: boolean): Promise<void> {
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
    const stopTask = stopCommands ? query?.stopTask?.bind(query) : undefined
    // A very early foreground command has no task ID yet. It can only receive the interrupt.
    const stops = stopTask
      ? this.backgroundTasks.commandTaskIds(this.commandsWaitedOn).map(async (id) => stopTask(id))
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

    this.machine.deliveredRef ??= await this.launchRefIfRecorded()
    this.machine.closeSession(this.machine.deliveredRef)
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
