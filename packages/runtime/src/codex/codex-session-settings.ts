import { ApprovalModeSwitch, type ApprovalModeState } from '../approval-mode'
import { NextTurnSetting, sessionSettings, requestPlanMode } from '../next-turn'
import type {
  AgentInfo,
  ApprovalMode,
  ReasoningEffort,
  SessionHandle,
  SessionSettingsState,
} from '../runtime'
import type { LaunchSetting } from '../launch-settings'
import type { CodexMemoryConfigResult } from './memory-config'
import type { ThreadStartParams } from './protocol/v2/ThreadStartParams'
import type { ThreadResumeParams } from './protocol/v2/ThreadResumeParams'
import { isRecord } from '../wire-values'
import { assertPromptingProfile } from './runtime-parts/session-start'
import {
  launchSettingsFor,
  approvalProfileProblems,
  sandboxTypeOf,
  askPolicyOf,
  askBaselineOf,
  workRootsFor,
  collaborationModeFor,
  turnStartParams,
  type WorkspaceWritePolicy,
  type PlanPhase,
  CODEX_TOOLS_TURNED_OFF,
  CODEX_TOOLS_LEFT_ON,
} from './runtime-parts/request-params'

/** Requested choices and the values adopted by a Codex turn, including its rollback. */
export class CodexSessionSettings {
  constructor(
    private readonly cwd: string,
    approvalMode: ApprovalMode | undefined,
    seedModel: string | undefined,
    seedEffort: ReasoningEffort | undefined,
    seedPlanPhase: PlanPhase,
    seedWorkFolders: readonly string[],
    private readonly isShuttingDown: () => boolean,
    private readonly sharedSkillsRoot?: string,
    private readonly tempFolder?: string,
    private readonly agentFolder?: string,
  ) {
    this.approvals = new ApprovalModeSwitch(approvalMode)
    this.models = new NextTurnSetting<string | undefined>(seedModel)
    this.efforts = new NextTurnSetting<ReasoningEffort | undefined>(seedEffort)
    this.plan = new NextTurnSetting<PlanPhase>(seedPlanPhase)
    this.folders = new NextTurnSetting<readonly string[]>([...seedWorkFolders])
  }

  private readonly models: NextTurnSetting<string | undefined>
  private readonly efforts: NextTurnSetting<ReasoningEffort | undefined>
  private readonly plan: NextTurnSetting<PlanPhase>

  private readonly folders: NextTurnSetting<readonly string[]>

  // Never cleared, so an echo that lags a turn is still filtered by askBaselineOf.
  private readonly workFoldersSent = new Set<string>()

  // Remember server roots until the first work folder is sent, then preserve that original baseline.
  private theThreadsOwnRoots: ReadonlySet<string> = new Set()

  // Requested settings take effect only when a turn adopts them; disclosures use effective settings.
  readonly approvals: ApprovalModeSwitch

  // Last complete workspaceWrite echo; askBaselineOf drops roots only we added.
  private observedAskPolicy: WorkspaceWritePolicy | null = null

  get approval(): ApprovalModeState {
    return { effective: this.approvals.effective, requested: this.approvals.requested }
  }

  setApprovalMode(mode: ApprovalMode): Promise<void> {
    this.approvals.request(mode)
    return Promise.resolve()
  }

  get planNeedsGoAhead(): boolean {
    return this.plan.requested === 'planning'
  }

  get settings(): SessionSettingsState {
    return sessionSettings(this.models, this.efforts, this.plan)
  }

  setModel(model: string | undefined): Promise<void> {
    if (this.isShuttingDown()) {
      return Promise.reject(new Error('cannot change the model: this session is no longer active'))
    }
    this.models.request(model)
    return Promise.resolve()
  }

  get workFolders(): NonNullable<SessionHandle['workFolders']> {
    return { effective: this.folders.effective, requested: this.folders.requested }
  }

  setWorkFolders(folders: readonly string[]): void {
    this.folders.request([...folders])
  }

  setReasoningEffort(effort: ReasoningEffort | undefined): Promise<void> {
    if (this.isShuttingDown()) {
      return Promise.reject(new Error('cannot change the effort: this session is no longer active'))
    }
    this.efforts.request(effort)
    return Promise.resolve()
  }

  // Never-planned stays distinct from left-plan: only the latter reasserts the sticky default mode.
  setPlanMode(on: boolean): Promise<void> {
    if (this.isShuttingDown()) {
      return Promise.reject(new Error('cannot change plan mode: this session is no longer active'))
    }
    return requestPlanMode(this.plan, on)
  }

  private _launchSettings: readonly LaunchSetting[] | undefined

  get launchSettings(): readonly LaunchSetting[] | undefined {
    return this._launchSettings
  }

  // Thread config carries effort too, so initial work and compaction agree with the first turn.
  prepareOpening(
    params: ThreadStartParams | ThreadResumeParams,
    memoryConfig: CodexMemoryConfigResult | undefined,
  ): void {
    const effort = this.efforts.requested
    if (effort !== undefined) params.config = { ...params.config, model_reasoning_effort: effort }
    this._launchSettings = launchSettingsFor(
      params,
      memoryConfig,
      this.plan.requested,
      this.approvals.effective,
      CODEX_TOOLS_TURNED_OFF,
      CODEX_TOOLS_LEFT_ON,
    )
  }

  openingWorkRoots(): readonly string[] {
    return this.sendingWorkFolders(this.approvals.effective, this.folders.effective)
  }

  validateApprovalProfile(response: unknown): void {
    const r = isRecord(response) ? response : {}
    this.observeAskPolicy(r['sandbox'])
    assertPromptingProfile(r, this.approvals.effective)
  }

  // Only a complete workspaceWrite echo updates the remembered policy.
  private observeAskPolicy(value: unknown): void {
    const policy = askPolicyOf(value)
    if (policy === null) return
    this.observedAskPolicy = policy
    if (this.workFoldersSent.size === 0) this.theThreadsOwnRoots = new Set(policy.writableRoots)
  }

  // Record roots before writing the request so an immediate echo cannot become the baseline.
  private sendingWorkFolders(
    approvalMode: ApprovalMode | undefined,
    folders: readonly string[],
  ): readonly string[] {
    const roots = workRootsFor(approvalMode, [
      ...folders,
      this.sharedSkillsRoot,
      this.tempFolder,
      this.agentFolder === this.cwd ? undefined : this.agentFolder,
    ])
    for (const root of roots) this.workFoldersSent.add(root)
    return roots
  }

  profileProblems(params: unknown): readonly string[] {
    const settings =
      isRecord(params) && isRecord(params['threadSettings']) ? params['threadSettings'] : {}
    this.observeAskPolicy(settings['sandboxPolicy'])
    const problems = approvalProfileProblems(
      settings['approvalsReviewer'],
      settings['approvalPolicy'],
      sandboxTypeOf(settings['sandboxPolicy']),
      this.approvals.effective,
    )
    return problems
  }

  assertTurnModel(agentInfo: AgentInfo | undefined): void {
    const plannedPhase = this.plan.requested
    if (plannedPhase !== 'never' && !agentInfo?.model && this.models.requested === undefined) {
      throw new Error(
        `cannot start a ${plannedPhase === 'planning' ? 'plan-mode' : 'post-plan'} turn: ` +
          'the app-server has not reported a model, and a collaboration mode requires one',
      )
    }
  }

  rollbackForTurn(): () => void {
    const modeBefore = this.approvals.effective
    const settingsBefore = {
      model: this.models.effective,
      effort: this.efforts.effective,
      phase: this.plan.effective,
      workFolders: this.folders.effective,
    }
    return () => {
      this.approvals.rollback(modeBefore)
      this.models.rollback(settingsBefore.model)
      this.efforts.rollback(settingsBefore.effort)
      this.plan.rollback(settingsBefore.phase)
      this.folders.rollback(settingsBefore.workFolders)
    }
  }

  // Build the wire parameters only when the handle is ready to write this adopted turn.
  adoptForTurn(agentInfo: AgentInfo | undefined) {
    const approvalMode = this.approvals.adopt()
    const askedModel = this.models.adopt()
    const askedEffort = this.efforts.adopt()
    const phase = this.plan.adopt()
    const workRoots = this.sendingWorkFolders(approvalMode, this.folders.adopt())
    const askBaseline = askBaselineOf(
      this.observedAskPolicy,
      this.workFoldersSent,
      this.theThreadsOwnRoots,
    )
    const intended = {
      ...((askedModel ?? agentInfo?.model) ? { model: askedModel ?? agentInfo?.model } : {}),
      ...((askedEffort ?? agentInfo?.reasoningEffort)
        ? { effort: askedEffort ?? agentInfo?.reasoningEffort }
        : {}),
    }
    return (threadId: string, text: string | null) =>
      turnStartParams(
        threadId,
        text,
        askedEffort,
        approvalMode,
        askBaseline,
        workRoots,
        collaborationModeFor(phase, intended),
        askedModel,
      )
  }
}
