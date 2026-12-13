import { PluginSupervisorError } from '../supervisor/protocol'
import type { PluginWorkQueue } from './plugin-work'
import type { LifecycleOptions, Running } from './types'

/**
 * How the controller stops: the drain that stops every run and waits for the queued work, and the
 * words for what still blocks a clean shutdown. It owns the drain's own state; the maps it reads
 * and clears are the controller's, shared by reference. A run that starts while the drain is under
 * way is handed to `stopForDrain`.
 */
export class PluginShutdown {
  private isDraining = false
  private drained = false
  private drainWork: Promise<void> | undefined
  private readonly drainStops = new Map<Running, Promise<void>>()
  get draining(): boolean {
    return this.isDraining
  }
  constructor(
    private readonly options: LifecycleOptions,
    private readonly pluginWork: PluginWorkQueue,
    private readonly runs: ReadonlyMap<string, Running>,
    private readonly blocks: ReadonlyMap<string, symbol>,
    private readonly cleanup: Set<string>,
    private readonly toolRestartBlocks: ReadonlyMap<string, symbol>,
    private readonly profileCalls: ReadonlyMap<string, AbortController>,
  ) {}
  stopForDrain(id: string, running: Running): void {
    if (this.drainStops.has(running)) return
    const stopped = (async () => {
      const [, exit] = await Promise.allSettled([
        Promise.resolve().then(() => running.run.stop()),
        running.run.exited,
      ])
      if (exit.status !== 'fulfilled')
        throw new PluginSupervisorError('cleanup-pending', {
          cause: new Error(`${running.package.manifest.id}: its exit was not proven`, {
            cause: exit.reason,
          }),
        })
      await running.revocation
      const repair = this.toolRestartBlocks.get(id)
      if (repair && this.runs.get(id) === running && this.blocks.get(id) === repair)
        this.cleanup.delete(id)
    })()
    void stopped.catch(() => undefined)
    this.drainStops.set(running, stopped)
  }
  /** Set before any run is stopped, so their proven exits count as the drain's own. */
  drain(): Promise<void> {
    this.isDraining = true
    for (const call of this.profileCalls.values()) call.abort()
    // Repeated calls share one drain.
    this.drainWork ??= (async () => {
      for (const [id, running] of this.runs) this.stopForDrain(id, running)
      // Queued plugin work may still start a run; ensureRunning stops it while draining.
      await this.pluginWork.settled()
      const results = await Promise.allSettled(this.drainStops.values())
      const failed = results.filter((one) => one.status === 'rejected')
      if (failed.length)
        throw new PluginSupervisorError('cleanup-pending', {
          cause:
            failed.length === 1
              ? failed[0]!.reason
              : new AggregateError(
                  failed.map((one) => one.reason),
                  'plugin runs did not stop',
                ),
        })
      // `drained` lets shutdownBlockers accept the one pending plugin operation; the next owner's
      // recovery finishes it.
      await this.options.state.withExclusive(async () => {
        this.drained = true
      })
      const blockers = this.shutdownBlockers()
      if (blockers.length)
        throw new PluginSupervisorError('cleanup-pending', {
          cause: new Error(`plugins can't shut down cleanly: ${blockers.join('; ')}`),
        })
    })()
    return this.drainWork
  }
  /**
   * After a drain, the pending operation on one plugin, and that plugin's cleanup, do not block:
   * every run's exit was proven and the next owner's recovery finishes it.
   */
  cleanForShutdown(): boolean {
    return this.shutdownBlockers().length === 0
  }
  /** What stops a clean shutdown, in plain words, so a refused drain names its cause. */
  shutdownBlockers(): string[] {
    const pending = this.options.state.inspect().pending
    const leftover = this.drained ? pending?.next?.pluginId : undefined
    const blockers: string[] = []
    for (const id of this.pluginWork.ids())
      blockers.push(`${id} has a lifecycle operation in progress`)
    if (pending !== null && leftover === undefined) {
      const { action, pluginId } = pending.request.consent
      blockers.push(`an unfinished ${action} of ${pluginId ?? 'plugins'}`)
    }
    for (const id of this.cleanup)
      if (id !== leftover) blockers.push(`${id} has not proven its cleanup`)
    if (this.draining)
      for (const [id, run] of this.runs) if (!run.ended) blockers.push(`${id} is still running`)
    return blockers
  }
}
