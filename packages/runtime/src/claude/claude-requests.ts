import type {
  ElicitationRequest,
  ElicitationResult,
  PermissionResult,
  PermissionUpdate,
} from '@anthropic-ai/claude-agent-sdk'
import { AnswerRefused } from '../answer-refused'
import type { ApprovalModeSwitch } from '../approval-mode'
import { boundPermissionDetail, MAX_PERMISSION_DETAIL_CHARS, type RuntimeEvent } from '../events'
import { RequestBroker } from '../internal/request-broker'
import type { SessionMachine } from '../internal/session-machine'
import {
  mcpElicitation,
  elicitationContent,
  elicitationQuestions,
  opensALink,
  serverAsks,
  type McpElicitation,
} from '../mcp-elicitation'
import {
  answerToForward,
  duplicateAnswerKey,
  isAlwaysHonoured,
  persistenceOf,
  publishedOffer,
  type PermissionDecision,
  type PermissionOutcome,
  type PlanConsent,
  unanswerableOptionLabel,
  type UserInputQuestion,
  type UserInputResponse,
} from '../permission'
import { isAutoApprove } from '../runtime'
import { wordsForACard } from '../words-on-a-card'
import { askedEditOf } from './asked-edit'
import type { ClaudeSessionSettings } from './claude-session-settings'
import type { ClaudeToolInventory } from './claude-tool-inventory'
import type { TodoPlan } from './todo-plan'
import {
  allowRulesOf,
  alwaysGrantOf,
  CLAUDE_AVAILABLE_DECISIONS,
  claudeAnswerText,
  claudeElicitationPrompt,
  claudeFreeformResponse,
  claudeQuestions,
  claudeScope,
  cliRowOf,
  ELICITATION_ID_PREFIX,
  ASKS_OF_TOOL,
  FILE_TOOLS,
  keptByTheCli,
  planDocument,
  sessionGrantOf,
  summarizeForDetail,
  userInputPrompt,
  wholeToolsOf,
  type ToolPermissionOptions,
} from './permission-offers'
import { keepAllowRules } from './persisted-rules'
import { errorMessage } from '../wire-values'

export const USER_INPUT_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode'])

const PLAN_GESTURES = new Map<string, boolean>([
  ['ExitPlanMode', false],
  ['EnterPlanMode', true],
])

function planConsentOf(gesture: boolean | undefined): { consent?: PlanConsent } {
  if (gesture === undefined) return {}
  return { consent: gesture ? 'start-planning' : 'stop-planning' }
}

const CONSENT_ONLY_USER_INPUT = new Set(['EnterPlanMode'])

class SessionGrants {
  private readonly blanketGranted = new Set<string>()

  grantAll(toolName: string): void {
    this.blanketGranted.add(toolName)
  }

  get blanket(): readonly string[] {
    return [...this.blanketGranted]
  }
}

export const WHY_THIS_GUARD_ASKS = {
  questions: 'BroCrew routes questions and plans to the user, in every mode',
  files: 'BroCrew asks for a file it is handed where reading it would ask',
} as const

const NOT_HANDED_OVER =
  'The person said no to handing this over, so nothing was sent or changed. You can do the same without the file.'

const OUR_OWN_ASK_REASONS: readonly string[] = Object.values(WHY_THIS_GUARD_ASKS)

function offersAStandingRule(options: ToolPermissionOptions): boolean {
  return Array.isArray(options.suggestions) && options.suggestions.length > 0
}

function askMarks(options: ToolPermissionOptions): {
  suppressAlwaysAllowRule?: true
  defaultToNo?: true
} {
  return {
    ...(options.suppressAlwaysAllowRule === true ? { suppressAlwaysAllowRule: true as const } : {}),
    ...(options.defaultToNo === true ? { defaultToNo: true as const } : {}),
  }
}

function providerReasonOf(
  options: ToolPermissionOptions,
  marks: ReturnType<typeof askMarks>,
): { providerReason?: string } {
  const said = options.decisionReason
  if (marks.suppressAlwaysAllowRule !== true && marks.defaultToNo !== true) return {}

  const cleaned = wordsForACard(said)
  if (cleaned === null) return {}
  if (OUR_OWN_ASK_REASONS.some((ours) => cleaned.includes(ours))) return {}
  return { providerReason: cleaned }
}

interface RequestSession {
  readonly machine: Pick<
    SessionMachine,
    'beginWait' | 'endWait' | 'abandonWait' | 'requestInterrupt'
  >
  readonly inventory: Pick<ClaudeToolInventory, 'isThisAppsTool'>
  readonly todoPlan: Pick<TodoPlan, 'document'>
  filesToAskFor(input: Record<string, unknown>): Promise<string[]>
  readonly allowRules: Set<string>
  isShuttingDown(): boolean
  emit(event: RuntimeEvent): void
}

export class ClaudeRequests {
  private readonly cardWithdrawn = (id: string): void =>
    this.session.emit({ type: 'request_resolved', id })
  private readonly permissions = new RequestBroker<PermissionDecision>(
    () => this.session.isShuttingDown(),
    () => ({ outcome: 'deny', message: 'session closed' }),
    this.cardWithdrawn,
  )
  private readonly userInputs = new RequestBroker<UserInputResponse>(
    () => this.session.isShuttingDown(),
    () => ({ kind: 'reject' }),
    this.cardWithdrawn,
  )

  private readonly sessionGrants = new SessionGrants()

  private readonly offeredDecisions = new Map<string, ReadonlySet<PermissionOutcome>>()

  private readonly askedQuestions = new Map<string, readonly UserInputQuestion[]>()

  private readonly elicitationForms = new Map<string, McpElicitation>()

  private readonly answeredByAPerson = new Set<string>()

  private readonly planGestures = new Map<string, boolean>()

  /** The last time everything that waited was settled, as by a Stop. */
  private settled: { readonly why: string } | null = null

  constructor(
    private readonly cwd: string,
    private readonly approvals: Pick<ApprovalModeSwitch, 'effective'>,
    private readonly settings: Pick<
      ClaudeSessionSettings,
      'planning' | 'settlePlan' | 'effectiveWorkFolders' | 'alwaysRulesFile' | 'answersFile'
    >,
    private readonly session: RequestSession,
  ) {}

  get blanketGrants(): readonly string[] {
    return this.sessionGrants.blanket
  }

  isPermissionPending(id: string): boolean {
    return this.permissions.has(id)
  }

  retireSettled(): void {
    this.permissions.retireSettled()
    this.userInputs.retireSettled()
  }

  settle(permissionAnswer?: PermissionDecision): void {
    const said = permissionAnswer?.outcome === 'deny' ? permissionAnswer.message : undefined
    this.settled = { why: said ?? 'session closed' }
    this.permissions.settleAll(permissionAnswer === undefined ? undefined : () => permissionAnswer)
    this.userInputs.settleAll()
  }

  private noteGranted(updates: readonly PermissionUpdate[]): void {
    for (const whole of wholeToolsOf(updates)) this.sessionGrants.grantAll(whole)
    for (const rule of allowRulesOf(updates)) this.session.allowRules.add(rule)
    const leaves = updates.some((update) => update.type === 'setMode' && update.mode !== 'plan')
    if (leaves && this.settings.planning) this.settings.settlePlan(false)
  }

  /** Ends the wait for an answer. On a session that is shutting down it drops it, and says no. */
  private waitIsOver(): boolean {
    if (this.session.isShuttingDown()) {
      this.session.machine.abandonWait()
      return false
    }
    this.session.machine.endWait()
    return true
  }

  private worksIn(): readonly string[] {
    return [this.cwd, ...this.settings.effectiveWorkFolders]
  }

  async respondPermission(id: string, decision: PermissionDecision): Promise<void> {
    const isSafeNegative = isAlwaysHonoured(decision.outcome)
    const offered = this.offeredDecisions.get(id)
    if (!isSafeNegative && offered && !offered.has(decision.outcome)) {
      throw new AnswerRefused(
        'not-offered',
        `decision '${decision.outcome}' is not offered by request ${id} ` +
          `(available: ${[...offered].join(', ')})`,
      )
    }
    if (!isSafeNegative && !CLAUDE_AVAILABLE_DECISIONS.includes(decision.outcome)) {
      throw new AnswerRefused(
        'not-offered',
        `decision '${decision.outcome}' is not one this adapter can honour ` +
          `(available: ${CLAUDE_AVAILABLE_DECISIONS.join(', ')})`,
      )
    }
    if (id.startsWith(ELICITATION_ID_PREFIX)) this.answeredByAPerson.add(id)
    if (!this.permissions.respond(id, decision)) {
      this.answeredByAPerson.delete(id)
      throw new AnswerRefused(
        'not-pending',
        `permission request ${id} is not pending (already answered, settled, or unknown)`,
      )
    }
  }

  async respondUserInput(id: string, response: UserInputResponse): Promise<void> {
    const questions = this.askedQuestions.get(id)
    if (response.kind === 'answer' && questions) {
      const forward = answerToForward(questions, response.answers)
      if (!forward.forwardable) {
        throw new AnswerRefused(
          'not-usable',
          `user-input request ${id} cannot be forwarded to the provider (${forward.why})`,
        )
      }

      const form = this.elicitationForms.get(id)
      const built = form === undefined ? null : elicitationContent(form, forward.values)
      if (built !== null && 'refusal' in built) {
        throw new AnswerRefused(
          'not-usable',
          `user-input request ${id} cannot be forwarded to the provider (${built.refusal})`,
        )
      }
    }

    const planGesture = this.planGestures.get(id)
    if (id.startsWith(ELICITATION_ID_PREFIX)) this.answeredByAPerson.add(id)
    if (!this.userInputs.respond(id, response)) {
      this.answeredByAPerson.delete(id)
      throw new AnswerRefused(
        'not-pending',
        `user-input request ${id} is not pending (already answered, settled, or unknown)`,
      )
    }

    if (planGesture !== undefined && response.kind === 'answer')
      this.settings.settlePlan(planGesture)
  }

  async handleCanUseTool(
    toolName: string,
    input: Record<string, unknown>,
    options: ToolPermissionOptions,
  ): Promise<PermissionResult> {
    const id = options.toolUseID
    if (this.session.isShuttingDown()) return { behavior: 'deny', message: 'session closed' }
    if (USER_INPUT_TOOLS.has(toolName)) {
      if (CONSENT_ONLY_USER_INPUT.has(toolName)) {
        const gesture = PLAN_GESTURES.get(toolName)
        if (gesture !== undefined) this.settings.settlePlan(gesture)
        return { behavior: 'allow' }
      }
      return this.handleUserInput(id, toolName, input, options)
    }

    if (isAutoApprove({ approvalMode: this.approvals.effective }) && !this.settings.planning) {
      return { behavior: 'allow' }
    }

    const kind = FILE_TOOLS.has(toolName) ? 'file' : 'command'
    const { settled } = this
    const ours = this.session.inventory.isThisAppsTool(toolName)
    const handed = ours ? await this.session.filesToAskFor(input) : []
    const asks = handed.length > 0 ? 'hand-over-files' : ASKS_OF_TOOL.get(toolName)
    const fileChanges = kind === 'file' ? await askedEditOf(toolName, input, this.cwd) : undefined
    if (this.session.isShuttingDown()) return { behavior: 'deny', message: 'session closed' }
    // A Stop came during the look: nobody is asked any more.
    if (this.settled !== null && this.settled !== settled)
      return { behavior: 'deny', message: this.settled.why }
    // Asked for a file that the person has allowed in another question meanwhile.
    if (handed.length === 0 && options.decisionReason?.includes(WHY_THIS_GUARD_ASKS.files))
      return { behavior: 'allow' }

    const reservation = this.permissions.reserve(id, options.signal)
    if (!reservation.accepted) {
      return { behavior: 'deny', message: 'duplicate, aborted, or closed permission request' }
    }
    const marks = askMarks(options)

    const row = cliRowOf(toolName, options, this.worksIn())
    const scope = claudeScope(
      this.cwd,
      toolName,
      input,
      marks.suppressAlwaysAllowRule === true ||
        (this.settings.planning && !offersAStandingRule(options)) ||
        ours,
      row,
      this.settings.alwaysRulesFile,
      this.settings.answersFile === null ? 'this-folder' : 'this-agent',
    )
    this.offeredDecisions.set(id, new Set(scope.availableDecisions))
    this.session.emit({
      type: 'permission_request',
      id,
      kind,
      ...(asks === undefined ? {} : { asks }),
      action: toolName,

      ...marks,

      ...providerReasonOf(options, marks),

      ...boundPermissionDetail(
        handed.length > 0 ? handed.join('\n') : summarizeForDetail(toolName, input),
      ),
      ...(fileChanges === undefined ? {} : { fileChanges }),

      ...(options.title !== undefined && options.title.length <= MAX_PERMISSION_DETAIL_CHARS
        ? { summary: options.title }
        : {}),
      scope: {
        ...scope,
        ...(handed.length > 0 && { paths: handed, underDisclosed: false }),

        approvalMode: isAutoApprove({ approvalMode: this.approvals.effective }) ? 'auto' : 'ask',
      },
    })

    this.session.machine.beginWait()

    const decision = await reservation.response
    this.offeredDecisions.delete(id)
    if (!this.waitIsOver()) return { behavior: 'deny', message: 'session closed' }

    switch (decision.outcome) {
      case 'allow':
        // This grant applies once; the next call still needs approval.
        return decision.updatedInput
          ? { behavior: 'allow', updatedInput: decision.updatedInput }
          : { behavior: 'allow' }
      case 'allow_for_session': {
        const updates = sessionGrantOf(row)

        if (updates.length === 0) return { behavior: 'allow' }

        this.noteGranted(updates)
        return {
          behavior: 'allow',
          updatedPermissions: updates,

          decisionClassification: 'user_permanent',
        }
      }
      case 'allow_always': {
        if (!row.some(keptByTheCli)) return { behavior: 'allow' }
        const updates = this.keptHere(row) ? sessionGrantOf(row) : alwaysGrantOf(row)

        this.noteGranted(updates)
        return {
          behavior: 'allow',
          updatedPermissions: updates,
          decisionClassification: 'user_permanent',
        }
      }
      case 'allow_all_for_session': {
        this.sessionGrants.grantAll(toolName)
        return {
          behavior: 'allow',
          updatedPermissions: [
            { type: 'addRules', rules: [{ toolName }], behavior: 'allow', destination: 'session' },
          ],
          decisionClassification: 'user_permanent',
        }
      }
      case 'cancel':
        this.session.machine.requestInterrupt()
        return { behavior: 'deny', message: 'cancelled by user', interrupt: true }
      default:
        return {
          behavior: 'deny',
          message: decision.message ?? (handed.length > 0 ? NOT_HANDED_OVER : 'denied by user'),
        }
    }
  }

  /** Keeps an always answer in the agent's shared folder; false leaves keeping it to Claude Code. */
  private keptHere(row: readonly PermissionUpdate[]): boolean {
    const file = this.settings.answersFile
    if (file === null) return false
    try {
      keepAllowRules(file, allowRulesOf(row.filter(keptByTheCli)))
      return true
    } catch (error) {
      console.warn(`an always answer was kept for one conversation only: ${errorMessage(error)}`)
      return false
    }
  }

  private async handleUserInput(
    id: string,
    toolName: string,
    input: Record<string, unknown>,
    options: ToolPermissionOptions,
  ): Promise<PermissionResult> {
    const questions = claudeQuestions(toolName, input)

    if (toolName === 'AskUserQuestion' && questions.length === 0) {
      return { behavior: 'deny', message: 'AskUserQuestion carried no questions to ask' }
    }

    const duplicate = duplicateAnswerKey(questions, (question) => question.prompt)
    if (toolName === 'AskUserQuestion' && duplicate !== null) {
      return {
        behavior: 'deny',
        message:
          `AskUserQuestion asked more than one question with the same text (${JSON.stringify(duplicate)}), ` +
          'and the answers are keyed by that text — ask each question in its own words',
      }
    }

    const unanswerable = unanswerableOptionLabel(questions)
    if (toolName === 'AskUserQuestion' && unanswerable !== null) {
      return {
        behavior: 'deny',
        message:
          `AskUserQuestion offered an option whose label is blank (${JSON.stringify(unanswerable)}), ` +
          'and a blank option cannot be chosen — give every option a label with something in it',
      }
    }

    const reservation = this.userInputs.reserve(id, options.signal)
    if (!reservation.accepted) return { behavior: 'deny', message: 'declined by user' }

    this.askedQuestions.set(id, questions)

    const planGesture = PLAN_GESTURES.get(toolName)
    if (planGesture !== undefined) this.planGestures.set(id, planGesture)

    const plan = planDocument(toolName, input)
    if (plan) this.session.emit(this.session.todoPlan.document(plan))
    this.session.emit({
      type: 'user_input_request',
      id,
      prompt: userInputPrompt(toolName, options.title, plan !== ''),
      questions,

      ...planConsentOf(planGesture),
    })

    this.session.machine.beginWait()

    const response = await reservation.response

    this.askedQuestions.delete(id)
    this.planGestures.delete(id)

    if (!this.waitIsOver()) return { behavior: 'deny', message: 'declined by user' }

    if (response.kind !== 'answer') {
      const reason = response.reason?.trim() ?? ''
      return { behavior: 'deny', message: reason === '' ? 'declined by user' : reason }
    }
    if (toolName === 'AskUserQuestion') {
      const forward = answerToForward(questions, response.answers)
      if (!forward.forwardable) {
        return { behavior: 'deny', message: `answer cannot be forwarded (${forward.why})` }
      }

      const answers: Record<string, string> = Object.create(null)
      for (const q of questions)
        answers[q.prompt] = claudeAnswerText(forward.values.get(q.id) ?? [])

      const response_ = claudeFreeformResponse(forward.typed)
      return {
        behavior: 'allow',
        updatedInput: {
          ...input,
          answers,
          ...(response_ === undefined ? {} : { response: response_ }),
        },
      }
    }

    return { behavior: 'allow' }
  }

  async handleElicitation(
    request: ElicitationRequest,
    signal: AbortSignal,
    requestId: string,
  ): Promise<ElicitationResult> {
    if (this.session.isShuttingDown()) return { action: 'cancel' }
    const elicitation = mcpElicitation({
      serverName: request.serverName,
      message: request.message,
      mode: request.mode ?? 'form',
      requestedSchema: request.requestedSchema,
      url: request.url,
    })

    if (elicitation === null) return { action: 'cancel' }
    const id = `${ELICITATION_ID_PREFIX}${requestId}`
    const prompt = claudeElicitationPrompt(elicitation)

    const nobodyAnswered = (): boolean => !this.answeredByAPerson.delete(id)
    if (elicitation.mode === 'form' && elicitation.fields.length > 0) {
      const questions = elicitationQuestions(elicitation)
      const reservation = this.userInputs.reserve(id, signal)
      if (!reservation.accepted) return { action: 'cancel' }
      this.askedQuestions.set(id, questions)
      this.elicitationForms.set(id, elicitation)
      this.session.emit({
        type: 'user_input_request',
        id,
        prompt,
        questions,
        mcpServerAsks: serverAsks(elicitation),
      })
      this.session.machine.beginWait()
      const response = await reservation.response
      this.askedQuestions.delete(id)
      this.elicitationForms.delete(id)
      const settled = nobodyAnswered()
      if (!this.waitIsOver()) return { action: 'cancel' }
      if (settled) return { action: 'cancel' }
      if (response.kind !== 'answer') return { action: 'decline' }
      const forward = answerToForward(questions, response.answers)
      if (!forward.forwardable) return { action: 'decline' }
      const built = elicitationContent(elicitation, forward.values)
      if ('refusal' in built) return { action: 'decline' }

      return { action: 'accept', content: built.content as ElicitationResult['content'] }
    }

    const showsALink = opensALink(elicitation)
    const offer = publishedOffer(elicitation.mode === 'form' || showsALink ? ['allow'] : [])
    const reservation = this.permissions.reserve(id, signal)
    if (!reservation.accepted) return { action: 'cancel' }
    this.offeredDecisions.set(id, new Set(offer))
    this.session.emit({
      type: 'permission_request',
      id,

      kind: 'command',
      action: elicitation.serverName,
      ...boundPermissionDetail(prompt),

      mcpServerAsks: serverAsks(elicitation),

      cancelStopsNothing: true,
      scope: {
        paths: [],
        networkHosts: [],
        persistence: persistenceOf(offer),
        amendments: [],
        availableDecisions: offer,
        ...(elicitation.mode === 'form' || showsALink
          ? {}
          : { noPositiveBecause: 'could-not-represent-the-answers' as const }),

        underDisclosed: true,
        // Resolve settings before disclosure so a blank value cannot hide an approval request.
        approvalMode: isAutoApprove({ approvalMode: this.approvals.effective }) ? 'auto' : 'ask',
      },
    })
    this.session.machine.beginWait()
    const decision = await reservation.response
    this.offeredDecisions.delete(id)
    const settled = nobodyAnswered()
    if (!this.waitIsOver()) return { action: 'cancel' }
    if (settled) return { action: 'cancel' }

    if (decision.outcome === 'allow') {
      return showsALink ? { action: 'accept' } : { action: 'accept', content: {} }
    }
    if (decision.outcome !== 'cancel') return { action: 'decline' }

    return { action: 'cancel' }
  }
}
