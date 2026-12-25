import { withWorkerMemory } from '../worker-memory'
import startWorker from './window-reader.worker?nodeWorker'
import { debugIsOn, logDebug } from '../logging/log'
import { WindowReaderLifetime, WindowWorkerReader, type TimingReport } from './window-worker-reader'
import type { WindowStoreReader } from '../database/window-read-protocol'
import { checkpointMaker } from './window-fold-checkpoint'
import type { QuietBecause } from '../stall-watch'

/**
 * A read's timing lines are written only when it took this long, enqueue to release (card 1353).
 */
export const A_SLOW_WINDOW_READ_US = 1_000_000
/**
 * Holds each read's timing lines until its release, and writes them only for a slow or cancelled
 * read: every read wrote five lines, about 15,000 an hour, which kept the log to 3.5 hours. A
 * cancel is written at once with what came before it, since a hung worker may never release; what
 * follows it has no enqueue, so it is written too. A line bound to no read (`busy`) is written at
 * once. The reader's own bound on pending reads bounds what is held.
 *
 * `quietFor` says what the app was doing for most of the last so many ms. macOS may slow an app down,
 * its disk reads too, only while it is not the one in front.
 */
export function slowReadsOnly(
  write: TimingReport,
  quietFor?: (ms: number) => QuietBecause | null,
): TimingReport {
  const held = new Map<unknown, Parameters<TimingReport>[]>()
  return (phase, facts) => {
    const id = facts['id']
    if (id === undefined) return write(phase, facts)
    const lines = held.get(id) ?? []
    lines.push([phase, facts])
    held.set(id, lines)
    if (phase !== 'release' && phase !== 'cancel') return
    held.delete(id)
    const enqueued = lines.find(([one]) => one === 'enqueue')?.[1]['atUs']
    const released = facts['atUs']
    // A failed read empties the worker's kept folds, so it is written however quick (1514).
    const slow =
      phase === 'cancel' ||
      facts['outcome'] === 'failed' ||
      typeof enqueued !== 'number' ||
      typeof released !== 'number' ||
      released - enqueued >= A_SLOW_WINDOW_READ_US
    if (!slow) return
    if (quietFor && typeof enqueued === 'number' && typeof released === 'number')
      facts['app'] = quietFor((released - enqueued) / 1_000) ?? 'in-sight'
    for (const [one, its] of lines) write(one, its)
  }
}

export function startWindowReader(
  file: string,
  quietFor?: (ms: number) => QuietBecause | null,
): WindowStoreReader {
  return new WindowReaderLifetime(() => {
    const debug = debugIsOn()
    const worker = withWorkerMemory('window-reader', () =>
      startWorker({
        env: { ...process.env, BROCREW_WINDOW_READ_TIMING: debug ? '1' : '0' },
        workerData: { file, madeBy: checkpointMaker() },
        resourceLimits: { maxOldGenerationSizeMb: 1024, maxYoungGenerationSizeMb: 16 },
      }),
    )
    const workerId = worker.threadId
    return new WindowWorkerReader(
      worker,
      debug
        ? slowReadsOnly(
            (phase, facts) =>
              logDebug('window-reader-timing', phase, { pid: process.pid, workerId, ...facts }),
            quietFor,
          )
        : undefined,
    )
  })
}
