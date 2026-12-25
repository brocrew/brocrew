import type { EffortLevel, PermissionMode, Settings } from '@anthropic-ai/claude-agent-sdk'
import { NextTurnSetting } from '../next-turn'
import type { AgentInfo, ReasoningEffort, SessionSettingsState } from '../runtime'
import { claudeAutoMemoryDir } from './auto-memory'
import { localSettingsFilesOf } from './local-settings-location'
import type { KeptRuleLists } from './persisted-rules'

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

export interface ClaudeSettingsQuery {
  reloadPlugins?(): Promise<unknown>
  setModel?(model?: string): Promise<void>
  setPermissionMode?(mode: PermissionMode): Promise<unknown>
  applyFlagSettings?(settings: {
    effortLevel?: EffortLevel | null
    permissions?: Settings['permissions'] | null
  }): Promise<void>
}

interface SettingsSession {
  query(): ClaudeSettingsQuery | null
  isShuttingDown(): boolean
  selectContextModel(model: string | undefined): void
}

export class ClaudeSessionSettings {
  constructor(
    private readonly cwd: string,
    seedModel: string | undefined,
    requestedEffort: ReasoningEffort | undefined,
    seedPlanMode: boolean | undefined,
    seedWorkFolders: readonly string[],
    private readonly session: SettingsSession,
  ) {
    this.models = new NextTurnSetting(seedModel)
    this.efforts = new NextTurnSetting(requestedEffort)
    this.plan = new NextTurnSetting(seedPlanMode === true)
    this.folders = new NextTurnSetting<readonly string[]>([...seedWorkFolders])
  }

  get planning(): boolean {
    return this.plan.effective
  }

  settlePlan(on: boolean): void {
    this.plan.settle(on)
  }

  private readonly models: NextTurnSetting<string | undefined>
  private readonly efforts: NextTurnSetting<ReasoningEffort | undefined>
  private readonly plan: NextTurnSetting<boolean>

  private readonly folders: NextTurnSetting<readonly string[]>

  private keptRules: KeptRuleLists = {}

  /** A change of work folders sends all rules again, the `reading` ones among them. */
  launchFlagSettings(
    providerHome: string,
    kept: KeptRuleLists,
    reading: readonly string[],
  ): Settings {
    this.keptRules =
      reading.length === 0 ? kept : { ...kept, allow: [...(kept.allow ?? []), ...reading] }
    return flagSettingsFor(
      providerHome,
      this.keptRules,
      this.withSharedSkills(this.folders.effective),
    )
  }

  private ruleFile: string | null = null

  private localSettingsFiles: readonly string[] | null = null

  get alwaysRulesFile(): string | undefined {
    return this.ruleFile ?? undefined
  }

  /** The file the app itself keeps an always answer in; null: Claude Code keeps it. */
  answersFile: string | null = null

  noteAlwaysRulesFile(agentFolder?: string): void {
    const { files } = localSettingsFilesOf(agentFolder ?? this.cwd)
    this.answersFile = agentFolder === undefined ? null : (files[0] ?? null)
    this.localSettingsFiles = files
    this.ruleFile = files[0] ?? null
  }

  launchLocalFiles(): readonly string[] {
    if (this.localSettingsFiles === null) this.noteAlwaysRulesFile()
    return this.localSettingsFiles ?? []
  }

  private sharedSkillsRoot?: string
  noteSharedSkills(root: string | undefined): void {
    this.sharedSkillsRoot = root
  }
  private withSharedSkills(folders: readonly string[]): readonly string[] {
    return this.sharedSkillsRoot ? [...new Set([...folders, this.sharedSkillsRoot])] : folders
  }

  get settings(): SessionSettingsState {
    return {
      model: { effective: this.models.effective, requested: this.models.requested },
      reasoningEffort: { effective: this.efforts.effective, requested: this.efforts.requested },
      planMode: { effective: this.plan.effective, requested: this.plan.requested },
    }
  }

  setModel(model: string | undefined): Promise<void> {
    if (this.session.isShuttingDown()) {
      return Promise.reject(new Error('cannot change the model: this session is no longer active'))
    }
    if (!this.session.query()?.setModel) {
      return Promise.reject(
        new Error('cannot change the model: the pinned SDK query exposes no setModel()'),
      )
    }
    this.models.request(model)
    return Promise.resolve()
  }

  setReasoningEffort(effort: ReasoningEffort | undefined): Promise<void> {
    if (this.session.isShuttingDown()) {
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
    if (!this.session.query()?.applyFlagSettings) {
      return Promise.reject(
        new Error('cannot change the effort: the pinned SDK query exposes no applyFlagSettings()'),
      )
    }
    this.efforts.request(effort)
    return Promise.resolve()
  }

  setPlanMode(on: boolean): Promise<void> {
    if (this.session.isShuttingDown()) {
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
    if (!this.session.query()?.setPermissionMode) {
      return Promise.reject(
        new Error('cannot start plan mode: the pinned SDK query exposes no setPermissionMode()'),
      )
    }
    this.plan.request(true)
    return Promise.resolve()
  }

  get effectiveWorkFolders(): readonly string[] {
    return this.folders.effective
  }

  get workFolders(): {
    readonly effective: readonly string[]
    readonly requested: readonly string[]
  } {
    return { effective: this.effectiveWorkFolders, requested: this.folders.requested }
  }

  setWorkFolders(folders: readonly string[]): void {
    this.folders.request([...folders])
  }

  private ultracodeAsked = false

  askedForUltracode(): void {
    this.ultracodeAsked = true
  }

  private _agentInfo: AgentInfo | undefined

  private effortReported: { level: string; model: string; asked: string | undefined } | undefined

  get agentInfo(): AgentInfo | undefined {
    return this._agentInfo
  }

  noteReportedEffort(level: string): void {
    const model = this._agentInfo?.model
    if (model === undefined) return
    this.effortReported = { level, model, asked: this.efforts.effective }
    this._agentInfo = { model, reasoningEffort: level, reasoningEffortReported: true }
  }

  noteReportedModel(model: string): void {
    const asked = this.efforts.effective
    const reported = this.effortReported
    this._agentInfo =
      reported !== undefined && reported.model === model && reported.asked === asked
        ? {
            model,
            reasoningEffort: reported.level,
            reasoningEffortReported: true,
          }
        : {
            model,
            ...(asked ? { reasoningEffort: asked, reasoningEffortReported: false } : {}),
          }
  }

  /**
   * Apply the queued settings, awaiting each acknowledgement with no clock (card 197): a slow PC must
   * not lose a model or effort change. When the CLI exits, the SDK rejects every pending request
   * (measured). A silent CLI shows as a stalled turn (`StallWatchdog`); closing the session ends it.
   */
  async applyPendingSettings(failTurn: (error: unknown) => void): Promise<void> {
    try {
      if (this.sharedSkillsRoot) {
        // No clock (card 197): a slow reload is waited for, and the SDK rejects it if the CLI exits.
        await this.session.query()?.reloadPlugins?.()
      }

      // Each setting adopts the value it sent: a choice made while Claude acknowledges stays pending.
      if (this.models.pending) {
        const model = this.models.requested
        await this.session.query()?.setModel?.(model)
        this.models.adoptSent(model)
        this.session.selectContextModel(this.models.effective)
      }
      if (this.efforts.pending) {
        const wanted = this.efforts.requested

        await this.session.query()?.applyFlagSettings?.({
          effortLevel: wanted === undefined ? null : claudeEffort(wanted),
          ...(this.ultracodeAsked ? { ultracode: true } : {}),
        })
        this.efforts.adoptSent(wanted)
      }
      if (this.folders.pending) {
        const next = this.folders.requested

        if (!sameFolders(next, this.folders.effective)) {
          const query = this.session.query()
          if (!query?.applyFlagSettings) {
            throw new Error(
              'cannot change the work folders: the pinned SDK query exposes no applyFlagSettings()',
            )
          }

          await query.applyFlagSettings({
            permissions: flagPermissionsOf(this.keptRules, this.withSharedSkills(next)),
          })
        }
        this.folders.adoptSent(next)
      }
      if (this.plan.pending) {
        const phase = this.plan.requested
        await this.session.query()?.setPermissionMode?.(permissionModeFor(phase))
        this.plan.adoptSent(phase)
      }
    } catch (error) {
      failTurn(error)
      throw error
    }
  }
}
