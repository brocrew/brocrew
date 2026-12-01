import { PluginSupervisorError } from '../supervisor/protocol'
import { bounded, type PluginWorkQueue } from './plugin-work'
import type { Running } from './types'

function keepWhenIdle(running: Running) {
  // Once bound, the broker also knows if a cancelled call has lost its receipt.
  return running.broker?.keepWhenIdle() ?? running.completionReceipts === true
}

export class ToolHostWork {
  private readonly queuedIdleStops = new WeakSet<Running>()
  private readonly toolRestarts = new Map<
    string,
    { runId: string | undefined; work: Promise<void> }
  >()

  constructor(
    private readonly runs: ReadonlyMap<string, Running>,
    private readonly queue: PluginWorkQueue,
    private readonly hasLease: () => boolean,
    private readonly cycle: (
      id: string,
      runId: string | undefined,
      stopped: () => void,
      restart: boolean,
    ) => Promise<void>,
  ) {}

  restart(id: string, runId: string | undefined, stopped: () => void): Promise<void> {
    const prior = this.toolRestarts.get(id)
    if (prior) {
      if (runId !== undefined && prior.runId !== runId)
        return Promise.reject(new PluginSupervisorError('unavailable'))
      return prior.work.then(stopped)
    }
    const work = this.queue
      .run(id, () => this.cycle(id, runId, stopped, true))
      .finally(() => {
        if (this.toolRestarts.get(id)?.work === work) this.toolRestarts.delete(id)
      })
    this.toolRestarts.set(id, { runId, work })
    return work
  }
  observeToolBroker(id: string, runId: string, broker: NonNullable<Running['broker']>): void {
    const running = this.runs.get(id)
    if (running?.run.runId === runId) running.broker = broker
  }
  /** The owner revokes synchronously; the physical stop commits in the same queue as restart and attach. */
  stopIdlePluginTools(onlyId?: string, runId?: string): void {
    if (this.hasLease()) return
    for (const [id, running] of this.runs) {
      if (onlyId !== undefined && (id !== onlyId || running.run.runId !== runId)) continue
      if (this.queuedIdleStops.has(running) || keepWhenIdle(running)) continue
      this.queuedIdleStops.add(running)
      void this.queue
        .run(id, async () => {
          this.queuedIdleStops.delete(running)
          if (this.hasLease() || this.runs.get(id) !== running || keepWhenIdle(running)) return
          await this.cycle(id, running.run.runId, () => running.broker?.confirmExit(), false)
        })
        .catch((error) => console.warn(`[plugins] ${id}: idle stop pending`, error))
    }
  }
}

export function proveToolStop(running: Running) {
  running.exitProven = true
  const notify = running.onStopProof
  delete running.onStopProof
  notify?.()
}

/** The attempt can time out. Its positive stop or the run's exit can still wake the current owner. */
export async function waitForToolStop(running: Running, late: () => void) {
  const observed = new Promise<void>((resolve) => {
    running.onStopProof = resolve
  })
  const stopping = (async () => {
    await running.run.stop()
    proveToolStop(running)
  })()
  try {
    await bounded(() => Promise.race([stopping, observed]))
  } catch (error) {
    if (running.exitProven) late()
    else running.onStopProof = late
    throw error
  }
}
