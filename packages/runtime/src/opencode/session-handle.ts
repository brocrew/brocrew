import type { SessionStatus } from '@brobot2/shared'
import { isInside } from '@brobot2/shared/paths'
import { AnswerRefused } from '../answer-refused'
import type { AgentToolset } from '../agent-tools'
import { ApprovalModeSwitch } from '../approval-mode'
import {
  StdioRequestRefused,
  type StdioIncoming,
  type StdioTransport,
} from '../internal/stdio-transport'
import type { RuntimeEvent } from '../events'
import { AsyncQueue } from '../internal/async-queue'
import { DeltaCoalescer } from '../internal/delta-coalescer'
import { RequestBroker } from '../internal/request-broker'
import { startEndedBy } from '../internal/start-ended'
import {
  SessionMachine,
  type RefusedLoginSaid,
  type TurnOutcome,
} from '../internal/session-machine'
import { MAY_STILL_BE_READING, stallNotice, StallWatchdog } from '../internal/stall-watchdog'
import { StoppedBeforeSend } from '../managed-plugin-session'
import { NextTurnSetting, requestPlanMode, sessionSettings, type PlanPhase } from '../next-turn'
import {
  answerToForward,
  type PermissionDecision,
  type UserInputQuestion,
  type UserInputResponse,
} from '../permission'
import {
  boundCommands,
  type ProviderCommand,
  type ProviderCommandAnswer,
} from '../provider-commands'
import type {
  AgentInfo,
  ApprovalMode,
  ApprovalModeState,
  CompactResult,
  ReasoningEffort,
  SessionHandle,
  SessionSettingsState,
  TurnProvenance,
} from '../runtime'
import { ResumeError, StartRefused } from '../runtime'
import type { SessionRef } from '../session-ref'
import type { ToolAnswer } from '../tool-answer'
import { isRecord, readField, readNumber, readOptionalString, readString } from '../wire-values'
import { endpointModelOf, opencodeModel, type PreparedLaunch } from './launch'
import { howItFailed, modelFailure, NO_ANSWER, refusesTheModel } from './model-failure'
import { OpencodeNormalizer, type MessageReceipt } from './normalize'
import { mcpToolOf } from './tool-naming'
import { elicitationAnswer, permissionAnswer, permissionCard, questionsOf } from './requests'

/** JSON-RPC codes of the ACP agent. */
const INVALID_PARAMS = -32602
const AUTH_REQUIRED = -32000

export interface OpencodeSessionOptions {
  readonly cwd: string
  readonly onAKey: boolean
  readonly agentTools: AgentToolset | undefined
  readonly approvalMode: ApprovalMode | undefined
  readonly planPhase: PlanPhase
  readonly model: string | undefined
  readonly effort: ReasoningEffort | undefined
  readonly workFolders: readonly string[]
}

/** How often a run OpenCode started by itself is asked whether it still goes. */
const OWN_RUN_CHECK_MS = 1000

/** What the program last said each session option is set to, and which values it takes. */
type Offered = ReadonlyMap<string, { current: string; values: ReadonlySet<string> }>

export class OpencodeSessionHandle implements SessionHandle {
  private readonly queue = new AsyncQueue<RuntimeEvent>()
  private readonly coalescer = new DeltaCoalescer((event) => this.deliver(event))
  private readonly machine = new SessionMachine((event) => this.emit(event))
  private readonly stallWatchdog = new StallWatchdog(
    StallWatchdog.reporterFor(
      this.machine,
      () => this.isShuttingDown,
      () => this.machine.deliveredStatus,
      (event) => this.emit(event),
      // A server without a key is the person's own, and a slow computer reads for minutes.
      (idleMs) => (this.options.onAKey ? stallNotice(idleMs, false) : MAY_STILL_BE_READING),
    ),
  )
  private readonly normalizer: OpencodeNormalizer
  private readonly permissions = new RequestBroker<PermissionDecision>(
    () => this.isShuttingDown,
    () => ({ outcome: 'cancel' }),
  )
  private readonly userInputs = new RequestBroker<UserInputResponse>(
    () => this.isShuttingDown,
    () => ({ kind: 'reject' }),
  )
  private readonly offeredDecisions = new Map<string, ReadonlySet<string>>()
  private readonly asked = new Map<string, readonly UserInputQuestion[]>()
  private readonly approvals: ApprovalModeSwitch
  private readonly models: NextTurnSetting<string | undefined>
  private readonly efforts: NextTurnSetting<ReasoningEffort | undefined>
  private readonly plan: NextTurnSetting<PlanPhase>
  private readonly folders: NextTurnSetting<readonly string[]>
  private offered: Offered = new Map()
  private commands: ProviderCommand[] = []
  private unrunnable: ReadonlySet<string> = new Set()
  /** Notifications that said something, counted so a run's end is not read across new output. */
  private heard = 0
  /** What the model has given to the prompt that is out. */
  private given: 'nothing' | 'thoughts' | 'an answer' = 'nothing'
  private following = false
  /** Set while a stopped session is being closed and resumed. */
  private reopened: Promise<void> | undefined
  private sessionRef: SessionRef | null = null
  private requestCount = 0
  /** Set while a prompt is out, so it is told once that its input was taken. */
  private accepted: (() => void) | undefined
  private closing: Promise<void> | null = null
  /** The model last found to have room for what every request carries. */
  private fitting: string | undefined
  /** How the last try of a request failed, while the turn that asked it is being ended. */
  private lastTry: Extract<RuntimeEvent, { type: 'error' }>['unanswered']
  /** Ends the wait for a model that is being loaded to see whether it has that room. */
  private checking: AbortController | undefined

  constructor(
    private readonly transport: StdioTransport,
    private readonly prepared: PreparedLaunch,
    private readonly options: OpencodeSessionOptions,
  ) {
    this.normalizer = new OpencodeNormalizer(prepared.mcpServers, prepared.service)
    this.approvals = new ApprovalModeSwitch(options.approvalMode)
    this.models = new NextTurnSetting(options.model)
    this.fitting = options.model
    this.efforts = new NextTurnSetting(options.effort)
    this.plan = new NextTurnSetting(options.planPhase)
    this.folders = new NextTurnSetting<readonly string[]>([...options.workFolders])
    this.machine.markStarting()
    void this.read()
  }

  noteReceipt(receipt: MessageReceipt): void {
    this.normalizer.noteReceipt(receipt)
  }

  /** Initialize, then open a new conversation or the one `target` names. */
  async open(target: SessionRef | undefined, phase: (name: Phase) => void): Promise<void> {
    phase('initialize-sent')
    await this.transport.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { elicitation: { form: {} }, session: { compaction: {} } },
    })
    phase('initialized')
    phase('thread-sent')
    const where = this.where()
    let answer: unknown
    if (target === undefined) answer = await this.transport.request('session/new', where)
    else {
      try {
        answer = await this.transport.request('session/resume', {
          ...where,
          sessionId: target.sessionId,
        })
      } catch (error) {
        throw new ResumeError(target, `OpenCode could not resume it: ${wordsOf(error)}`, {
          cause: startEndedBy(error),
          noSuchSession: isNoSuchSession(error),
        })
      }
    }
    phase('thread-answered')
    const sessionId = target?.sessionId ?? readOptionalString(answer, 'sessionId')
    if (sessionId === undefined) {
      throw new StartRefused('opencode', 'session/new', 'It named no session.', { cause: answer })
    }
    this.note(answer)
    this.sessionRef = {
      provider: 'opencode',
      sessionId,
      cwd: this.options.cwd,
      rotation: target?.rotation ?? 0,
    }
    await this.apply()
    phase('validated')
    this.machine.sessionStarted(this.sessionRef, target === undefined ? 'started' : 'resumed')
  }

  get ref(): SessionRef | null {
    return this.sessionRef
  }

  events(): AsyncIterable<RuntimeEvent> {
    return this.queue
  }

  status(): SessionStatus {
    return this.machine.deliveredStatus
  }

  isRetiring(): boolean {
    return this.machine.state === 'closing'
  }

  get providerPid(): number | undefined {
    return this.transport.pid
  }

  awaitProcessExit(): Promise<void> | undefined {
    return this.transport.quiesced ?? this.transport.exited
  }

  get agentInfo(): AgentInfo {
    const model = endpointModelOf(this.offered.get('model')?.current ?? '')
    const effort = this.heldEffort
    return {
      ...(model !== null && { model }),
      ...(effort !== undefined && { reasoningEffort: effort, reasoningEffortReported: true }),
    }
  }

  /** The level the program sends; `default` is OpenCode naming none. */
  private get heldEffort(): ReasoningEffort | undefined {
    const held = this.offered.get('effort')?.current
    return held === 'default' ? undefined : held
  }

  get approval(): ApprovalModeState {
    return { effective: this.approvals.effective, requested: this.approvals.requested }
  }

  /** OpenCode keeps its own "always allow" rules, which this app does not read. */
  get blanketGrants(): readonly string[] {
    return []
  }

  get settings(): SessionSettingsState {
    return sessionSettings(this.models, this.efforts, this.plan)
  }

  get planNeedsGoAhead(): boolean {
    return this.plan.requested === 'planning'
  }

  get workFolders() {
    return { effective: this.folders.effective, requested: this.folders.requested }
  }

  setApprovalMode(mode: ApprovalMode): Promise<void> {
    this.approvals.request(mode)
    return Promise.resolve()
  }

  setModel(model: string | undefined): Promise<void> {
    return this.change('model', () => this.models.request(model))
  }

  setReasoningEffort(effort: ReasoningEffort | undefined): Promise<void> {
    return this.change('effort', () => this.efforts.request(effort))
  }

  setPlanMode(on: boolean): Promise<void> {
    if (this.isShuttingDown) return this.change('plan mode', () => {})
    return requestPlanMode(this.plan, on)
  }

  setWorkFolders(folders: readonly string[]): void {
    this.folders.request([...folders])
  }

  async send(text: string, _origin?: TurnProvenance, onInputAccepted?: () => void): Promise<void> {
    if (this.machine.beginTurn() === null) throw this.machine.refusedTurn()
    await this.prompt(text, onInputAccepted)
  }

  /** OpenCode compacts on its own command, as a turn, and reads no instructions for it. */
  async compact(instructions?: string): Promise<CompactResult> {
    if (this.machine.beginTurn() === null) throw this.machine.refusedTurn()
    await this.prompt('/compact')
    return {
      compacted: true,
      ...(instructions?.trim() && { note: 'OpenCode compacts without instructions.' }),
    }
  }

  providerCommands(): Promise<ProviderCommandAnswer> {
    const { commands, dropped } = boundCommands(this.commands)
    const answer = { commands, prefix: '/', ...(dropped > 0 && { dropped }) }
    this.queue.push({ type: 'provider_commands', ...answer, source: 'opencode/available_commands' })
    return Promise.resolve(answer)
  }

  toolAnswer(toolCallId: string): ToolAnswer | null {
    return this.normalizer.toolAnswer(toolCallId)
  }

  waitForAPerson(): () => void {
    return this.machine.holdWait()
  }

  respondPermission(id: string, decision: PermissionDecision): Promise<void> {
    const offered = this.offeredDecisions.get(id)
    if (offered && !offered.has(decision.outcome)) {
      return Promise.reject(
        new AnswerRefused(
          'not-offered',
          `permission request ${id} did not offer ${decision.outcome}`,
        ),
      )
    }
    if (!this.permissions.respond(id, decision)) return Promise.reject(notPending(id))
    return Promise.resolve()
  }

  respondUserInput(id: string, response: UserInputResponse): Promise<void> {
    const questions = this.asked.get(id)
    if (response.kind === 'answer' && questions) {
      const forward = answerToForward(questions, response.answers)
      if (!forward.forwardable) {
        return Promise.reject(
          new AnswerRefused('not-usable', `user-input request ${id}: ${forward.why}`),
        )
      }
    }
    if (!this.userInputs.respond(id, response)) return Promise.reject(notPending(id))
    return Promise.resolve()
  }

  /** The cancelled turn ends when the program answers its prompt. */
  interrupt(): Promise<void> {
    if (!this.machine.hasProviderWork || !this.sessionRef) return Promise.resolve()
    this.settleCards()
    if (this.machine.hasActiveTurn) {
      this.machine.requestInterrupt()
      this.checking?.abort()
      this.transport.notify('session/cancel', { sessionId: this.sessionRef.sessionId })
      return Promise.resolve()
    }
    // With no prompt out a cancel ends nothing; closing the session interrupts its run.
    this.endTurnOutput()
    this.machine.forceEnd(false)
    return (this.reopened = this.reopen(this.sessionRef.sessionId))
  }

  private async reopen(sessionId: string): Promise<void> {
    await this.transport.request('session/close', { sessionId })
    const where = { sessionId, ...this.where() }
    this.note(await this.transport.request('session/resume', where))
  }

  /** The folders a session is opened or resumed with. */
  private where(folders: readonly string[] = this.folders.effective): Record<string, unknown> {
    return {
      cwd: this.options.cwd,
      mcpServers: [],
      ...(folders.length > 0 && { additionalDirectories: folders }),
    }
  }

  close(): Promise<void> {
    return (this.closing ??= this.doClose())
  }

  private async doClose(): Promise<void> {
    this.machine.beginClose()
    this.checking?.abort()
    this.settleCards()
    this.endTurnOutput()
    if (this.machine.hasProviderWork) {
      this.machine.requestInterrupt()
      this.machine.forceEnd()
    }
    await this.transport.close()
    await this.prepared.close()
    this.machine.closeSession(this.sessionRef)
    this.queue.close()
  }

  private get isShuttingDown(): boolean {
    return this.machine.isTerminal || this.machine.state === 'closing'
  }

  private change(what: string, request: () => void): Promise<void> {
    if (this.isShuttingDown) {
      return Promise.reject(new Error(`cannot change ${what}: this session is no longer active`))
    }
    request()
    return Promise.resolve()
  }

  private settleCards(): void {
    this.permissions.settleAll()
    this.userInputs.settleAll()
  }

  private async prompt(text: string, onInputAccepted?: () => void): Promise<void> {
    this.approvals.adopt()
    try {
      await this.reopened
      await this.apply()
    } catch (error) {
      this.machine.failTurn(wordsOf(error), { neverSent: true })
      // Rejecting gives the message back to who sent it, here and below, in the program's words.
      throw error instanceof StdioRequestRefused
        ? new Error(wordsOf(error), { cause: error })
        : error
    }
    const model = this.models.effective
    const isUnchecked = model !== undefined && model !== this.fitting
    const isTooSmall =
      isUnchecked && !this.machine.stopAskedOfTheOpenWork && !(await this.fits(model))
    // OpenCode ignores a cancel with no prompt out, so a stop asked meanwhile ends the turn here.
    if (this.machine.stopAskedOfTheOpenWork) {
      this.machine.failTurn('Stopped before it was sent.', { neverSent: true })
      throw new StoppedBeforeSend()
    }
    if (isTooSmall) {
      // `modelFailure` knows this for a context that is too small by its words.
      const said = `What every request carries exceeds the context length of ${model}.`
      this.machine.failTurn(said, { neverSent: true })
      // The line above says what to do; this is shown beside the message box, or to an agent.
      throw new Error(`Not sent: ${model} has too little context.`)
    }
    this.fitting = model
    const command = /^\/(\S+)/.exec(text.trim())?.[1]
    if (command !== undefined && this.unrunnable.has(command)) {
      this.machine.failTurn(`OpenCode’s /${command} can’t run here yet.`, { neverSent: true })
      throw new Error(`Not sent: /${command} can’t run here.`)
    }
    this.accepted = onInputAccepted
    // A turn that only condenses the conversation is asked for no answer.
    this.given = /^\/compact\b/.test(text) ? 'an answer' : 'nothing'
    void this.transport
      .request('session/prompt', {
        sessionId: this.sessionRef!.sessionId,
        prompt: [{ type: 'text', text }],
      })
      .then(
        (answer) => this.answered(answer),
        (error: unknown) => this.refused(error),
      )
  }

  private fits(model: string): Promise<boolean> {
    this.checking = new AbortController()
    return this.prepared.fits(model, this.checking.signal)
  }

  private takeInput(): void {
    const accepted = this.accepted
    this.accepted = undefined
    accepted?.()
  }

  private async answered(answer: unknown): Promise<void> {
    await this.readerCaughtUp()
    this.takeInput()
    this.endTurnOutput()
    const stop = readString(answer, 'stopReason')
    if (stop === 'refusal') {
      this.completePrompt('failed', 'The model refused to answer.')
      return
    }
    if (stop === 'max_tokens') {
      this.push({ type: 'error', message: 'The answer reached the output limit.', fatal: false })
    }
    if (stop === 'end_turn' && this.given === 'thoughts') this.completePrompt('failed', NO_ANSWER)
    else this.completePrompt(stop === 'cancelled' ? 'interrupted' : 'completed')
  }

  private async refused(error: unknown): Promise<void> {
    // A dead program rejects every request; the reader says so once, as the end of the session.
    if (!(error instanceof StdioRequestRefused)) return
    await this.readerCaughtUp()
    this.takeInput()
    this.endTurnOutput()
    const message = wordsOf(error)
    const said =
      codeOf(error) === AUTH_REQUIRED
        ? { loginRefused: true as const, ...(this.options.onAKey && { onAKey: true as const }) }
        : refusesTheModel(message)
          ? { refusedOver: 'model' as const }
          : undefined
    const how = said === undefined && !this.plainly(message) ? gaveUp(error) : undefined
    this.lastTry = how && { ...how, from: this.prepared.service, gaveUp: true }
    this.completePrompt('failed', message, said)
    this.lastTry = undefined
  }

  /**
   * An answer to a prompt is the open turn's own: OpenCode sends no end for a run it started
   * itself, so no other ending is owed that it could be.
   */
  private completePrompt(outcome: TurnOutcome, message?: string, refused?: RefusedLoginSaid): void {
    // Says why to whoever gave the work, in the line a person reads. A refused key has its own mark
    // and way forward.
    const plain = this.plainly(message ?? '')?.presentation.message
    const why =
      message === undefined || refused?.loginRefused ? undefined : { message: plain ?? message }
    this.machine.completeTurn(outcome, message, undefined, 'the-open-turn', refused, why)
  }

  /**
   * An answer resolves apart from the stream of notifications written before it. Those are
   * already buffered, so one turn of the event loop applies them all before the turn ends.
   */
  private readerCaughtUp(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve))
  }

  private endTurnOutput(): void {
    for (const event of this.normalizer.flush()) this.push(event)
    this.permissions.retireSettled()
    this.userInputs.retireSettled()
  }

  /** Bring the program's session up to the requested settings before a turn. */
  private async apply(): Promise<void> {
    const sessionId = this.sessionRef!.sessionId
    const set = async (configId: string, value: string): Promise<void> => {
      if (this.offered.get(configId)?.current === value) return
      this.note(
        await this.transport.request('session/set_config_option', { sessionId, configId, value }),
      )
    }
    if (this.folders.pending) {
      this.note(
        await this.transport.request('session/resume', {
          sessionId,
          ...this.where(this.folders.requested),
        }),
      )
      this.folders.adopt()
    }
    await set('model', opencodeModel(this.models.requested))
    this.models.adopt()
    await set('mode', this.plan.requested === 'planning' ? 'plan' : 'build')
    this.plan.adopt()
    // Offered only for a model that has levels to choose between.
    const asked = this.efforts.requested ?? 'default'
    if (this.offered.get('effort')?.values.has(asked)) await set('effort', asked)
    // In effect is the level the program holds: it keeps its own when the one asked for is not offered.
    this.efforts.adoptSent(this.heldEffort)
  }

  /** Keep the options an answer or an update states. */
  private note(from: unknown): void {
    const options = isRecord(from) ? from['configOptions'] : undefined
    if (!Array.isArray(options)) return
    this.offered = new Map(
      options.filter(isRecord).map((option) => [
        readString(option, 'id'),
        {
          current: readString(option, 'currentValue'),
          values: new Set(
            Array.isArray(option['options'])
              ? option['options'].map((one) => readString(one, 'value'))
              : [],
          ),
        },
      ]),
    )
  }

  /** The plain line for a failure, for the model in use. */
  private plainly(said: string) {
    const settingHelps = this.prepared.settingHelps(this.models.effective)
    return modelFailure(said, { settingHelps, ifUnreached: this.prepared.ifUnreached })
  }

  private emit(event: RuntimeEvent): void {
    this.coalescer.feed(
      event.type === 'error'
        ? {
            ...event,
            ...this.plainly(event.message),
            ...(this.lastTry && { unanswered: this.lastTry }),
          }
        : event,
    )
  }

  private deliver(event: RuntimeEvent): void {
    this.machine.noteDelivered(event, this.stallWatchdog)
    this.queue.push(event)
    if (!this.following && this.isOwnRun()) void this.followOwnRun()
  }

  private push(event: RuntimeEvent): void {
    if (event.type === 'assistant_delta' || event.type === 'tool_call') this.given = 'an answer'
    else if (event.type === 'thinking' && this.given === 'nothing') this.given = 'thoughts'
    if (!this.machine.isTerminal) this.emit(event)
  }

  /** A run OpenCode started by itself is going, or was and has not been ended. */
  private isOwnRun(): boolean {
    const { machine } = this
    return !this.isShuttingDown && machine.hasProviderWork && !machine.hasActiveTurn
  }

  /**
   * A finished sub-agent or background shell wakes OpenCode with no prompt out, and ACP sends no
   * end for that run, so it is asked after until it has none going.
   */
  private async followOwnRun(): Promise<void> {
    this.following = true
    while (this.isOwnRun()) {
      await new Promise((resolve) => setTimeout(resolve, OWN_RUN_CHECK_MS))
      const heard = this.heard
      if (await this.runGoes()) continue
      await this.readerCaughtUp()
      const cards = this.permissions.pendingCount + this.userInputs.pendingCount
      if (!this.isOwnRun() || heard !== this.heard || cards > 0) continue
      this.endTurnOutput()
      this.machine.completeTurn('completed')
    }
    this.following = false
  }

  /**
   * OpenCode's steering method answers `promptRequired` only when no run is going. A going run
   * refuses an image with no content, so asking never adds to the conversation.
   */
  private async runGoes(): Promise<boolean> {
    try {
      const answer = await this.transport.request('_session/steering', {
        sessionId: this.sessionRef?.sessionId,
        prompt: [{ type: 'image', data: '', mimeType: 'image/png' }],
      })
      return readString(answer, 'outcome') !== 'promptRequired'
    } catch {
      return true
    }
  }

  /**
   * OpenCode lists its commands, then `compact`, then skills. It answers a command's prompt at
   * once and sends nothing of the run, so commands are left out; the rest run as turns.
   */
  private noteCommands(from: unknown): void {
    const listed = (Array.isArray(from) ? from : []).map((command) => ({
      name: readString(command, 'name'),
      ...(readOptionalString(command, 'description') && {
        description: readString(command, 'description'),
      }),
    }))
    const compact = listed.findIndex((command) => command.name === 'compact')
    const first = compact < 0 ? listed.length : compact
    this.unrunnable = new Set(listed.slice(0, first).map((command) => command.name))
    this.commands = listed.slice(first)
  }

  /** The one reader of the program's messages, until its stream ends. */
  private async read(): Promise<void> {
    for await (const message of this.transport.incoming()) {
      if (message.kind === 'notification') this.notified(message.method, message.params)
      else void this.requested(message)
    }
    if (this.isShuttingDown) return
    const reason: unknown = this.transport.closedSignal?.reason
    this.settleCards()
    this.machine.fatalError(wordsOf(reason ?? new Error('OpenCode stopped')))
    this.queue.close()
    await this.prepared.close()
  }

  private notified(method: string, params: unknown): void {
    if (method !== 'session/update' || !isRecord(params)) return
    // History replayed for another session, or before this one is named, is not this transcript's.
    if (this.sessionRef && params['sessionId'] !== this.sessionRef.sessionId) return
    const update = params['update']
    const kind = readString(update, 'sessionUpdate')
    if (kind === 'config_option_update') this.note(update)
    if (kind === 'available_commands_update' && isRecord(update)) {
      this.noteCommands(update['availableCommands'])
    }
    const events = this.normalizer.apply(update)
    if (events.length > 0) {
      this.heard += 1
      this.takeInput()
    }
    for (const event of events) this.push(event)
  }

  private async requested(message: Extract<StdioIncoming, { kind: 'request' }>): Promise<void> {
    const params = isRecord(message.params) ? message.params : {}
    if (message.method === 'session/request_permission') {
      await this.askPermission(message.id, params)
    } else if (message.method === 'elicitation/create') {
      await this.askQuestions(message.id, params)
    } else {
      this.transport.respondError(message.id, -32601, `${message.method} is not supported`)
    }
  }

  /** Answer a request whose child may be gone by now. */
  private reply(id: string | number, result: unknown): void {
    if (!this.transport.closedSignal?.aborted) this.transport.respond(id, result)
  }

  /** The server and tool of an MCP tool's `server_tool` name. */
  private mcpTool(name: string): { server: string; tool: string } | undefined {
    return mcpToolOf(this.prepared.mcpServers, name)
  }

  /**
   * Whether a call needs no card: `auto`, an edit of the agent's own memory, or a BroCrew tool
   * that stays inside this app.
   */
  private async allowedUnasked(params: Record<string, unknown>): Promise<boolean> {
    if (this.approvals.effective === 'auto') return true
    const call = isRecord(params['toolCall']) ? params['toolCall'] : {}
    if (call['kind'] === 'edit' && this.editsOnlyMemory(call)) return true
    const named = this.mcpTool(readString(call, 'name'))
    const tools = this.options.agentTools
    if (named === undefined || named.server !== tools?.server) return false
    return tools.tools.some((one) => one.name === named.tool)
  }

  private editsOnlyMemory(call: Record<string, unknown>): boolean {
    const locations = Array.isArray(call['locations']) ? call['locations'] : []
    return (
      locations.length > 0 &&
      locations.every((location) => {
        const path = readString(location, 'path')
        return this.prepared.memoryFolders.some((folder) =>
          isInside(folder, path, { orSame: false }),
        )
      })
    )
  }

  private async askPermission(
    requestId: string | number,
    params: Record<string, unknown>,
  ): Promise<void> {
    if (await this.allowedUnasked(params)) {
      this.reply(requestId, permissionAnswer({ outcome: 'allow' }))
      return
    }
    const id = `permission-${String(++this.requestCount)}`
    const reservation = this.permissions.reserve(id)
    if (reservation.accepted) {
      const card = permissionCard(id, params, this.options.cwd, (name) => this.mcpTool(name))
      if (card.type === 'permission_request') {
        this.offeredDecisions.set(id, new Set(card.scope.availableDecisions))
      }
      this.push(card)
    }
    const decision = await this.waitFor(reservation.response)
    this.offeredDecisions.delete(id)
    this.reply(requestId, permissionAnswer(decision))
    // A person's `cancel` ends the turn as well; a card a stop or a close settled needs no second.
    const stopping = this.isShuttingDown || this.machine.stopAskedOfTheOpenWork
    if (decision.outcome === 'cancel' && !stopping) await this.interrupt()
  }

  private async askQuestions(
    requestId: string | number,
    params: Record<string, unknown>,
  ): Promise<void> {
    const id = `question-${String(++this.requestCount)}`
    const reservation = this.userInputs.reserve(id)
    if (reservation.accepted) {
      const questions = questionsOf(params)
      this.asked.set(id, questions)
      this.push({
        type: 'user_input_request',
        id,
        prompt: readString(params, 'message'),
        questions,
        isBlocking: true,
      })
    }
    const response = await this.waitFor(reservation.response)
    this.asked.delete(id)
    this.reply(requestId, elicitationAnswer(params, response))
  }

  private async waitFor<T>(response: Promise<T>): Promise<T> {
    this.machine.beginWait()
    const answered = await response
    if (this.isShuttingDown) this.machine.abandonWait()
    else this.machine.endWait()
    return answered
  }
}

type Phase = 'initialize-sent' | 'initialized' | 'thread-sent' | 'thread-answered' | 'validated'

function notPending(id: string): AnswerRefused {
  return new AnswerRefused('not-pending', `request ${id} is not pending`)
}

function codeOf(error: unknown): unknown {
  return error instanceof StdioRequestRefused && isRecord(error.refusal)
    ? error.refusal['code']
    : undefined
}

/** The program's own words for a refusal, or the error's. */
function wordsOf(error: unknown): string {
  if (error instanceof StdioRequestRefused) {
    return readOptionalString(error.refusal, 'message') ?? error.message
  }
  return error instanceof Error ? error.message : String(error)
}

/** How the last try of a request failed, from what the program reports beside its words. */
function gaveUp(error: unknown) {
  if (!(error instanceof StdioRequestRefused)) return undefined
  const data = readField(error.refusal, 'data')
  return howItFailed({
    type: readString(data, 'errorName'),
    status: readNumber(data, 'status'),
    message: wordsOf(error),
  })
}

function isNoSuchSession(error: unknown): boolean {
  if (codeOf(error) !== INVALID_PARAMS) return false
  const data = (error as StdioRequestRefused).refusal as { data?: unknown }
  return readOptionalString(data.data, 'sessionId') !== undefined
}
