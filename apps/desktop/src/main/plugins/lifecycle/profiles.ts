import { PluginProfileLedger } from './profile-ledger'
import { applyPluginConfiguration } from './configuration'
import { refuse } from './refusals'
import type { AgentViews } from './agent-views'
import type { PluginWorkQueue } from './plugin-work'
import type { LifecycleWorkspace } from './types'

export interface ProfileChange {
  pluginId: string
  installId: string
  incarnation: string
  revision: number
  proposal: unknown
}

interface ProfilePeers {
  screen: AgentViews['screen']
  admitted(handle: LifecycleWorkspace, id: string, installId: string): boolean
}

/** Owns profile revision reservation, application and cancellation of in-flight requests. */
export class PluginProfiles {
  private readonly calls = new Map<string, AbortController>()

  constructor(
    private readonly root: string,
    private readonly queue: PluginWorkQueue,
    private readonly peers: ProfilePeers,
  ) {}

  revision(
    handle: LifecycleWorkspace,
    id: string,
    installId: string,
    allowLedgerV2: boolean,
  ): Promise<number> {
    return this.queue.run(id, async () => {
      const screen = this.peers.screen(handle, id)
      if (screen.installation.installId !== installId) return refuse()
      return new PluginProfileLedger(this.root).revision(installId, allowLedgerV2)
    })
  }

  apply(
    handle: LifecycleWorkspace,
    input: ProfileChange,
    callerSignal?: AbortSignal,
  ): Promise<void> {
    return this.queue.run(input.pluginId, async () => {
      const screen = this.peers.screen(handle, input.pluginId)
      if (
        screen.installation.installId !== input.installId ||
        screen.installation.incarnation !== input.incarnation
      )
        return refuse()
      const connection = await screen.connection
      if (!this.peers.admitted(handle, input.pluginId, input.installId)) return refuse()
      // Reserve the revision before applying, so a failed or ambiguous apply is never replayed.
      await new PluginProfileLedger(this.root).reserve(input.installId, input.revision)
      const abort = new AbortController()
      this.calls.set(input.pluginId, abort)
      try {
        if (!this.peers.admitted(handle, input.pluginId, input.installId)) return refuse()
        await applyPluginConfiguration(
          connection,
          input.proposal,
          input.revision,
          callerSignal ? AbortSignal.any([abort.signal, callerSignal]) : abort.signal,
          screen.workspaceId,
        )
        if (!this.peers.admitted(handle, input.pluginId, input.installId)) return refuse()
      } finally {
        if (this.calls.get(input.pluginId) === abort) this.calls.delete(input.pluginId)
      }
    })
  }

  abort(id: string): void {
    this.calls.get(id)?.abort()
  }

  abortAll(): void {
    for (const call of this.calls.values()) call.abort()
  }
}
