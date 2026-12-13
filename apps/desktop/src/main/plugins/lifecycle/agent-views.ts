import { observeAdmission, type AdmissionObserver } from '../route-admission-trace'
import { createContributionRegistry, pluginContributions } from '../contributions'
import type { AdmittedCatalogues } from './admitted-catalogues'
import { pending, refuse } from './refusals'
import type {
  ControllerWorkspace as Workspace,
  Installation,
  LifecycleOptions,
  LifecycleWorkspace,
  Running,
  WorkspaceAdmission,
  WorkspaceAdmissionCheck,
} from './types'

/** What the views ask of the controller that owns the running plugins and their admission. */
interface ViewPeers {
  workspace(handle: LifecycleWorkspace): Workspace
  current(id: string): Installation | undefined
  admitted(
    handle: LifecycleWorkspace,
    id: string,
    installId: string,
    observer?: AdmissionObserver,
  ): boolean
  admittedIn(
    workspace: Workspace,
    id: string,
    installId: string,
    read: WorkspaceAdmission,
    observer?: AdmissionObserver,
  ): boolean
  catalogueIdentity(): string
  draining(): boolean
}

/**
 * What agents and screens see of the plugins: each workspace's attached plugins, the scope an
 * agent waits on, the contributions a screen registers, and the host-changed listeners. It reads
 * the controller's maps (workspaces, runs, blocks, start failures, registrations, admitted
 * catalogues) by reference and owns the listener set and the checks of the views it has made.
 */
export class AgentViews {
  private readonly attachmentChecks = new WeakMap<object, WorkspaceAdmissionCheck>()
  constructor(
    private readonly options: LifecycleOptions,
    private readonly workspaces: ReadonlyMap<LifecycleWorkspace, Workspace>,
    private readonly runs: ReadonlyMap<string, Running>,
    private readonly blocks: ReadonlyMap<string, symbol>,
    private readonly startFailures: ReadonlyMap<string, string>,
    private readonly registrations: ReturnType<typeof createContributionRegistry>,
    private readonly admittedCatalogues: AdmittedCatalogues,
    private readonly peers: ViewPeers,
  ) {}
  /** The installs a consumer of this workspace may hold, for its detach notice. */
  consumerInstalls(handle: LifecycleWorkspace) {
    return [...this.peers.workspace(handle).installs].map(([pluginId, installId]) => ({
      pluginId,
      installId,
    }))
  }

  private readonly agentListeners = new Set<(workspaceId: string) => void>()
  onHostChanged(listener: (workspaceId: string) => void): () => void {
    this.agentListeners.add(listener)
    return () => {
      this.agentListeners.delete(listener)
    }
  }
  agentScopeChanged(): void {
    for (const workspace of this.workspaces.values())
      if (workspace.live)
        for (const listener of this.agentListeners) {
          try {
            listener(workspace.sink.workspaceId)
          } catch {
            /* A throwing listener does not stop the others. */
          }
        }
  }
  /** `off` means agents need not wait: not installed, failed to start, or serving no tools. */
  agentScope(workspaceId: string): { entries: readonly AgentScopeEntry[] } {
    if (this.peers.draining()) return pending()
    return this.withAgentScope(workspaceId, (scope) => scope)
  }
  /**
   * `current` stops returning true once `decide` returns; the call throws if the state changed
   * meanwhile.
   */
  withAgentScope<T>(
    workspaceId: string,
    decide: (
      scope: { entries: readonly AgentScopeEntry[] },
      current: (view: AgentAttachmentView) => boolean,
    ) => T extends PromiseLike<unknown> ? never : T,
  ): T {
    if (this.peers.draining()) return pending()
    return this.options.state.withWorkspaceAdmission((state) => {
      // A global restore changes every plugin; one plugin's operation leaves the others readable.
      if (state.pendingPlugin === '*') return pending()
      const active = state.installations
      const consumers = [...this.workspaces.values()].filter(
        (one) => one.live && one.sink.workspaceId === workspaceId,
      )
      if (!consumers.length) return refuse()
      const views = this.attachmentViews(workspaceId, state)
      const ids = new Set([
        ...(this.admittedCatalogues.get(this.peers.catalogueIdentity()) ?? []),
        ...state.guardIds,
        ...this.runs.keys(),
        ...consumers.flatMap((one) => [...one.installs.keys()]),
      ])
      const entries = [...ids].sort().map((pluginId): AgentScopeEntry => {
        const installed = active.find((one) => one.pluginId === pluginId)
        const run = this.runs.get(pluginId)
        if (this.blocks.has(pluginId) || pluginId === state.pendingPlugin)
          return { pluginId, is: 'pending' }
        if (!installed) return { pluginId, is: 'off' }
        // A plugin that failed to start is not starting: agents don't wait for it.
        if (!run && this.startFailures.has(pluginId)) return { pluginId, is: 'off' }
        if (
          run?.installId === installed.installId &&
          (!run.package.manifest.server || !pluginContributions(run.package).tools)
        )
          return { pluginId, is: 'off' }
        const view = views.find((one) => one.installation.pluginId === pluginId)
        return view ? { pluginId, is: 'admitted', view } : { pluginId, is: 'pending' }
      })
      let live = true
      const current = (view: AgentAttachmentView) =>
        live &&
        !this.peers.draining() &&
        this.attachmentChecks.get(view)?.(workspaceId, state) === true
      try {
        return decide({ entries }, current)
      } finally {
        live = false
      }
    })
  }
  /**
   * Empty when the workspace is gone or the state cannot be read.
   */
  agentAttachments(workspaceId: string) {
    if (
      ![...this.workspaces.values()].some((one) => one.live && one.sink.workspaceId === workspaceId)
    )
      return []
    try {
      return this.options.state.withWorkspaceAdmission((read) =>
        this.attachmentViews(workspaceId, read),
      )
    } catch {
      return []
    }
  }
  private attachmentViews(workspaceId: string, read: WorkspaceAdmission) {
    const handle = [...this.workspaces].find(
      ([, value]) => value.live && value.sink.workspaceId === workspaceId,
    )?.[0]
    if (!handle) return []
    return [...this.runs.keys()].sort().flatMap((id) => {
      try {
        const view = this.screenIn(handle, id, read)
        if (
          !view.package.manifest.server ||
          !view.package.compatibility.tools ||
          !pluginContributions(view.package).tools
        )
          return []
        const run = this.runs.get(id)!
        const attachment = {
          ...view,
          runId: run.run.runId,
          exited: run.run.exited,
          current: (observer?: AdmissionObserver) => {
            if (this.runs.get(id) !== run) {
              observeAdmission(observer, { condition: 'run-replaced' })
              return false
            }
            return this.peers.admitted(handle, id, view.installation.installId, observer)
          },
        }
        this.attachmentChecks.set(attachment, (workspaceId, read) => {
          const workspace = this.workspaces.get(handle)
          return (
            workspace?.live === true &&
            workspace.sink.workspaceId === workspaceId &&
            this.runs.get(id) === run &&
            this.peers.admittedIn(workspace, id, view.installation.installId, read)
          )
        })
        return [attachment]
      } catch {
        return []
      }
    })
  }
  contributions(handle: LifecycleWorkspace, id: string, switchRevision = 0) {
    const view = this.screen(handle, id)
    const running = this.runs.get(id)!
    const identity = {
      pluginId: id,
      releaseDigest: view.installation.release.archiveSha256,
      installId: view.installation.installId,
      incarnation: view.installation.incarnation,
      runId: running.run.runId,
      workspaceId: view.workspaceId,
      switchRevision,
    }
    return this.registrations.register(
      view.package,
      identity,
      () =>
        this.peers.admitted(handle, id, identity.installId) &&
        this.runs.get(id)?.run.runId === identity.runId &&
        this.peers.current(id)?.incarnation === identity.incarnation,
    )
  }
  screen(handle: LifecycleWorkspace, id: string) {
    return this.screenIn(handle, id, this.options.state.readWorkspaceAdmission())
  }
  private screenIn(handle: LifecycleWorkspace, id: string, read: WorkspaceAdmission) {
    const workspace = this.peers.workspace(handle),
      active = read.installations.find((one) => one.pluginId === id),
      run = this.runs.get(id)
    if (!active || !run || !this.peers.admittedIn(workspace, id, active.installId, read))
      return refuse()
    return {
      package: run.package,
      connection: run.run.ready(),
      installation: active,
      workspaceId: workspace.sink.workspaceId,
    }
  }
}

export type AgentAttachmentView = ReturnType<AgentViews['agentAttachments']>[number]
export type AgentScopeEntry =
  | { readonly pluginId: string; readonly is: 'admitted'; readonly view: AgentAttachmentView }
  | { readonly pluginId: string; readonly is: 'pending' | 'off' }
