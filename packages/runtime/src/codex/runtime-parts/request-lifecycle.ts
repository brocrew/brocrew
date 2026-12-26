import type { AgentToolset } from '../../agent-tools'
import type { ApprovalModeSwitch } from '../../approval-mode'
import type { RuntimeEvent } from '../../events'
import type { ApprovalOwner } from '../approval-owners'
import { RequestBroker } from '../../internal/request-broker'
import type { SessionMachine } from '../../internal/session-machine'
import { MessageActCalls, messageActFromReceipt } from '../../message-act'
import {
  publishedOffer,
  type PermissionDecision,
  type PermissionOutcome,
  type UserInputResponse,
} from '../../permission'
import { isAutoApprove } from '../../runtime'
import type { SessionRef } from '../../session-ref'
import { isRecord, numericIdFromKey, readString, requestKey } from '../../wire-values'
import type { CodexTransport } from '../codex-transport'
import { openCodexCoreMcp } from '../core-mcp'
import {
  codexElicitation,
  codexToolApproval,
  opensALink,
  type ClaimedToolApproval,
  type McpCallsInFlight,
} from '../external-mcp'
import { codexToolAnswerParts } from '../normalize'
import { withPlacesLookedAt } from '../patch-places'
import type { PatchTargets } from '../patch-targets'
import { handleAgentToolCall, type AgentCallContext } from './agent-tool-call'
import { answerPermission, answerUserInput } from './permission-responses'
import { elicitationCard } from './request-cards'
import { prepareApprovalRequest, prepareUserInputRequest } from './request-preparation'
import {
  elicitationPayloadFor,
  elicitationScopeProblem,
  requestScopeProblem,
  type ForwardedUserInput,
  serverRequestKind,
  safeRefusal,
  aToolApprovalsPositives,
  userInputPayloadFor,
  userInputDecline,
  codexDecision,
  type ServerRequestKind,
  type RequestState,
} from './server-requests'
import type { CodexTurn } from './turn-state'

interface CodexRequestContext {
  readonly transport: Pick<CodexTransport, 'respond' | 'respondError'>
  readonly cwd: string
  readonly providerHome: string
  readonly agentTools: AgentToolset | undefined
  readonly approvalOwners: readonly ApprovalOwner[]
  readonly machine: SessionMachine
  readonly approvals: ApprovalModeSwitch
  readonly patches: PatchTargets
  readonly mcpCalls: McpCallsInFlight
  terminated(): boolean
  isShuttingDown(): boolean
  ref(): SessionRef | null
  turn(): CodexTurn | null
  emit(event: RuntimeEvent): void
  stopTurn(id: string): Promise<void>
}

export class CodexRequestLifecycle {
  private readonly permissions = new RequestBroker<PermissionDecision>(
    () => this.context.isShuttingDown(),
    () => ({ outcome: 'deny', message: 'session closed' }),
    (id) => this.context.emit({ type: 'request_resolved', id }),
  )
  private readonly userInputs = new RequestBroker<UserInputResponse>(
    () => this.context.isShuttingDown(),
    () => ({ kind: 'reject' }),
  )

  private readonly inFlight = new Set<Promise<void>>()
  // One synchronous namespace: unseen -> claimed -> spent -> retired. Raw id types stay distinct.
  private readonly requestStates = new Map<string, RequestState>()
  // Numeric ids rise; an untracked one at or below this floor reads as spent.
  private maxRetiredNumericId = -1
  private messageTurn: CodexTurn | null = null
  private messageCalls = new MessageActCalls()
  /** How often everything that waited was settled, as by a Stop. */
  private settlings = 0

  constructor(private readonly context: CodexRequestContext) {}

  openCoreMcp(): ReturnType<typeof openCodexCoreMcp> {
    return openCodexCoreMcp(
      this.agentCallContext(),
      () => this.context.ref()?.sessionId ?? null,
      (id) => this.spendRequest(id),
    )
  }

  // Drop spent entries; the floor keeps numeric ids spent, but string ids become unseen again.
  retireSettled(): void {
    for (const [key, state] of this.requestStates) {
      if (state.phase !== 'spent') continue
      const numeric = numericIdFromKey(key)
      if (numeric !== null && numeric > this.maxRetiredNumericId) this.maxRetiredNumericId = numeric
      this.requestStates.delete(key)
    }
    this.permissions.retireSettled()
    this.userInputs.retireSettled()
  }

  private isRetiredRequestId(id: string | number): boolean {
    return typeof id === 'number' && id <= this.maxRetiredNumericId
  }

  get tombstoneCount(): number {
    return this.requestStates.size + this.permissions.answeredCount + this.userInputs.answeredCount
  }

  private scopeProblemFor(kind: ServerRequestKind, params: unknown): string | null {
    if (kind.kind !== 'elicitation') return this.serverRequestScopeProblem(params)
    return elicitationScopeProblem(params, this.context.ref(), this.context.turn())
  }

  private serverRequestScopeProblem(params: unknown): string | null {
    return requestScopeProblem(params, this.context.ref(), this.context.turn())
  }

  private phaseOf(id: string | number): 'unseen' | 'claimed' | 'spent' {
    const state = this.requestStates.get(requestKey(id))
    if (state) return state.phase
    return this.isRetiredRequestId(id) ? 'spent' : 'unseen'
  }

  // Mark spent before the wire write. Reentrant duplicates can never write a second answer.
  private spendRequest(id: string | number, write?: () => void): boolean {
    if (this.phaseOf(id) === 'spent') return false
    this.requestStates.set(requestKey(id), { phase: 'spent' })
    write?.()
    return true
  }

  // A claimed collision declines the existing owner once; spent or retired duplicates write nothing.
  private onIdCollision(id: string | number): void {
    const key = requestKey(id)
    const state = this.requestStates.get(key)
    if (state?.phase !== 'claimed') return
    this.consumeMessageCallOf(state)
    this.spendRequest(id, () =>
      this.context.transport.respond(state.rawId, safeRefusal(state.kind)),
    )
    if (this.settleOwnerFailClosed(key)) this.context.emit({ type: 'request_resolved', id: key })
  }

  private consumeMessageCallOf(state: Extract<RequestState, { phase: 'claimed' }>): void {
    if (state.messageCallId === undefined) return
    const turnId = this.context.turn()?.providerTurnId ?? ''
    this.messageCalls.consume(state.messageCallId, turnId, () => undefined)
  }

  private settleOwnerFailClosed(key: string): boolean {
    return (
      this.permissions.respond(key, {
        outcome: 'deny',
        message: 'duplicate provider request id',
      }) || this.userInputs.respond(key, { kind: 'reject' })
    )
  }

  receive(id: string | number, method: string, params: unknown): void {
    if (this.context.terminated()) return
    const phase = this.phaseOf(id)
    if (phase === 'spent') return
    const kind = serverRequestKind(method)
    if (kind.kind === 'unsupported') {
      if (phase === 'unseen')
        this.respondErrorToProvider(id, -32601, `unsupported request: ${method}`)
      return
    }
    if (this.scopeProblemFor(kind, params) !== null) {
      if (phase === 'unseen') this.respondToProvider(id, safeRefusal(kind))
      return
    }
    if (phase === 'claimed') {
      this.onIdCollision(id)
      return
    }
    this.requestStates.set(requestKey(id), { phase: 'claimed', rawId: id, kind })
    if (kind.kind === 'approval') {
      this.track(this.handleApproval(id, kind.approval, params))
    } else if (kind.kind === 'agentTool') {
      this.track(handleAgentToolCall(this.agentCallContext(), id, params))
    } else if (kind.kind === 'elicitation') {
      this.track(this.handleExternalMcpElicitation(id, params))
    } else {
      this.track(this.handleUserInputRequest(id, method, params))
    }
  }

  private callsForTheCurrentTurn(): MessageActCalls | undefined {
    if (this.context.terminated()) return undefined
    const turn = this.context.turn()
    if (turn === null) return undefined
    if (this.messageTurn !== turn) {
      this.messageCalls.close()
      this.messageCalls = new MessageActCalls()
      this.messageTurn = turn
    }
    return this.messageCalls
  }

  withMessageReceipt(event: RuntimeEvent, method: string, params: unknown): RuntimeEvent {
    if (method !== 'item/completed' || event.type !== 'tool_result' || !isRecord(params))
      return event
    const item = params['item']
    if (!isRecord(item) || item['tool'] !== 'message_agent') return event
    const dynamic =
      item['type'] === 'dynamicToolCall' &&
      (item['namespace'] === this.context.agentTools?.server || item['namespace'] === null)
    const mcp = item['type'] === 'mcpToolCall' && item['server'] === this.context.agentTools?.server
    if (!dynamic && !mcp) return event
    const act = this.callsForTheCurrentTurn()?.consume(
      event.id,
      readString(params, 'turnId'),
      (call) =>
        event.ok &&
        (dynamic || messageActFromReceipt(item['result'], codexToolAnswerParts(item)) === call.act)
          ? call.act
          : undefined,
    )
    return act === undefined ? event : { ...event, messageAct: act }
  }

  private agentCallContext(): AgentCallContext {
    return {
      tools: this.context.agentTools,
      states: this.requestStates,
      isShuttingDown: () => this.context.isShuttingDown(),
      turn: () => this.context.turn(),
      calls: () => this.callsForTheCurrentTurn(),
      respond: (id, value) => this.respondToProvider(id, value),
      track: (task) => this.track(task),
    }
  }

  // Spend first, settle the broker next, then dismiss a card only if it was still pending locally.
  resolved(params: unknown): void {
    const p = isRecord(params) ? params : {}
    const rawId = p['requestId']
    if (typeof rawId !== 'string' && typeof rawId !== 'number') return
    const key = requestKey(rawId)
    if (this.phaseOf(rawId) === 'unseen') return
    const alreadyResponded = this.phaseOf(rawId) === 'spent'
    const state = this.requestStates.get(key)
    if (state?.phase === 'claimed') this.consumeMessageCallOf(state)

    this.spendRequest(rawId)
    const wasPending =
      this.permissions.respond(key, { outcome: 'deny', message: 'resolved by the provider' }) ||
      this.userInputs.respond(key, { kind: 'reject' })
    if (wasPending && !alreadyResponded) this.context.emit({ type: 'request_resolved', id: key })
  }

  private respondToProvider(id: string | number, result: unknown): void {
    this.spendRequest(id, () => this.context.transport.respond(id, result))
  }

  private respondErrorToProvider(id: string | number, code: number, message: string): void {
    this.spendRequest(id, () => this.context.transport.respondError(id, code, message))
  }

  private async handleApproval(
    id: string | number,
    kind: 'command' | 'file',
    params: unknown,
  ): Promise<void> {
    if (this.context.isShuttingDown()) {
      this.respondToProvider(id, { decision: 'decline' })
      return
    }
    const targets = kind === 'file' ? this.context.patches.for(params) : []
    const { settlings } = this
    const fileChanges =
      targets.length === 0 ? targets : await withPlacesLookedAt(targets, this.context.cwd)
    // Codex may have taken it back meanwhile.
    if (this.phaseOf(id) !== 'claimed') return
    // Or a Stop came, or the turn it belongs to ended: nobody is asked any more.
    if (
      this.context.isShuttingDown() ||
      this.settlings !== settlings ||
      this.serverRequestScopeProblem(params) !== null
    ) {
      this.respondToProvider(id, { decision: 'decline' })
      return
    }
    const reservation = prepareApprovalRequest(
      id,
      kind,
      params,
      targets,
      fileChanges,
      this.context.providerHome,
      this.context.cwd,
      this.permissions,
      this.requestStates,
      this.context.approvals,
      (event) => this.context.emit(event),
    )
    if (reservation === null) {
      this.respondToProvider(id, { decision: 'decline' })
      return
    }
    this.context.machine.beginWait()

    const decision = await reservation.response
    if (this.context.isShuttingDown()) {
      this.context.machine.abandonWait()
      this.respondToProvider(id, { decision: 'decline' })
      return
    }
    if (decision.outcome === 'cancel') this.context.machine.requestInterrupt()
    this.context.machine.endWait()
    this.respondToProvider(id, { decision: codexDecision(decision) })
  }

  private async handleUserInputRequest(
    id: string | number,
    method: string,
    params: unknown,
  ): Promise<void> {
    const isPermission = method === 'item/permissions/requestApproval'
    if (this.context.isShuttingDown()) {
      this.respondToProvider(id, userInputDecline(isPermission))
      return
    }
    const reservation = prepareUserInputRequest(
      id,
      method,
      params,
      this.userInputs,
      this.requestStates,
      (event) => this.context.emit(event),
    )
    if (reservation === null) {
      this.respondToProvider(id, userInputDecline(isPermission))
      return
    }
    this.context.machine.beginWait()

    const response = await reservation.response
    if (this.context.isShuttingDown()) {
      this.context.machine.abandonWait()
      this.respondToProvider(id, userInputDecline(isPermission))
      return
    }
    this.context.machine.endWait()
    const forwarded = userInputPayloadFor(isPermission, params, response)
    this.respondToProvider(
      id,
      'payload' in forwarded ? forwarded.payload : userInputDecline(isPermission),
    )
  }

  // Correlate Codex tool approvals with a pending call. A server form or link is its own request.
  private async handleExternalMcpElicitation(id: string | number, params: unknown): Promise<void> {
    const elicitation = codexElicitation(params)
    if (this.context.isShuttingDown() || elicitation === null) {
      this.respondToProvider(id, safeRefusal({ kind: 'elicitation' }))
      return
    }
    const theFramesTurn =
      isRecord(params) && typeof params['turnId'] === 'string' ? params['turnId'] : ''
    const read = theFramesTurn === '' ? null : codexToolApproval(params)
    const claimedTool =
      read === null ? null : this.context.mcpCalls.claim(read.serverName, read.tool)
    const toolApproval: ClaimedToolApproval | null =
      read === null || claimedTool === null ? null : { ...read, tool: claimedTool }
    const confirmsAServersForm =
      toolApproval === null && elicitation.mode === 'form' && elicitation.fields.length === 0
    const askable = elicitation.mode === 'form' && toolApproval === null && !confirmsAServersForm
    // No answer cancels a server request; Codex's own approval safely declines it.
    const nobodysAnswer =
      toolApproval === null
        ? { action: 'cancel', content: null, _meta: null }
        : safeRefusal({ kind: 'elicitation' })
    const reservation = askable
      ? this.userInputs.reserve(requestKey(id))
      : this.permissions.reserve(requestKey(id))
    if (!reservation.accepted) {
      this.respondToProvider(id, nobodysAnswer)
      return
    }
    const claimed = this.requestStates.get(requestKey(id))
    const showsALink = toolApproval === null && opensALink(elicitation)
    const offer = publishedOffer(
      toolApproval !== null
        ? aToolApprovalsPositives(toolApproval)
        : confirmsAServersForm || showsALink
          ? ['allow']
          : [],
    )
    if (!askable && claimed?.phase === 'claimed') {
      claimed.allowed = new Set<PermissionOutcome>(offer)
      if (toolApproval !== null) claimed.approvesATool = toolApproval
      if (confirmsAServersForm) claimed.confirmsAServersForm = true
      if (showsALink) claimed.showsALink = true
    }
    // MCP cancellation answers the request only; it does not interrupt the turn.
    const cancelStopsNothing = { cancelStopsNothing: true as const }
    if (askable && claimed?.phase === 'claimed') {
      claimed.userInputPayload = (response): ForwardedUserInput =>
        elicitationPayloadFor(elicitation, response)
    }
    const approvalMode = isAutoApprove({ approvalMode: this.context.approvals.effective })
      ? 'auto'
      : 'ask'
    this.context.emit(
      elicitationCard(
        id,
        elicitation,
        askable,
        toolApproval,
        approvalMode,
        this.context.providerHome,
        offer,
        confirmsAServersForm,
        showsALink,
        cancelStopsNothing,
      ),
    )
    this.context.machine.beginWait()
    await reservation.response
    if (this.context.isShuttingDown()) {
      this.context.machine.abandonWait()
      this.respondToProvider(id, nobodysAnswer)
      return
    }
    this.context.machine.endWait()
    this.respondToProvider(id, nobodysAnswer)
  }

  // Validate and spend synchronously before the handler resumes. Agent tools alone write their later result.
  async respondPermission(id: string, decision: PermissionDecision): Promise<void> {
    answerPermission(
      id,
      decision,
      this.requestStates,
      this.permissions,
      this.context.machine,
      this.context.providerHome,
      this.context.approvalOwners,
      this.context.mcpCalls,
      (rawId, payload) =>
        this.spendRequest(rawId, () => this.context.transport.respond(rawId, payload)),
    )
  }

  async respondUserInput(id: string, response: UserInputResponse): Promise<void> {
    answerUserInput(id, response, this.requestStates, this.userInputs, (rawId, payload) =>
      this.spendRequest(rawId, () => this.context.transport.respond(rawId, payload)),
    )
  }

  closeMessageCalls(): void {
    this.messageCalls.close()
  }

  settle(): void {
    this.settlings += 1
    this.closeMessageCalls()
    this.permissions.settleAll()
    this.userInputs.settleAll()
  }

  private track(handler: Promise<void>): void {
    this.inFlight.add(handler)
    void handler.finally(() => this.inFlight.delete(handler)).catch(() => {})
  }

  drain(): Promise<void> {
    return Promise.allSettled([...this.inFlight]).then(() => undefined)
  }
}
