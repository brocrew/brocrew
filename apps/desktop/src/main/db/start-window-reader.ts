import { withWorkerMemory } from '../worker-memory'
import startWorker from './window-reader.worker?nodeWorker'
import { debugIsOn, logDebug } from '../logging/log'
import { WindowReaderLifetime, WindowWorkerReader, type TimingReport } from './window-worker-reader'
import type { WindowStoreReader } from '../database/window-read-protocol'
import { checkpointMaker } from './window-fold-checkpoint'

/** A read's timing lines are written only when it took this long, enqueue to release (card 1353). */
export const A_SLOW_WINDOW_READ_US = 1_000_000
/** Reads held until their release at most; one never released is forgotten, oldest first. */
const READS_HELD_AT_MOST = 1_000

/**
 * Holds each read's timing lines until its release, and writes them only for a slow or cancelled
 * read: every read wrote five lines, about 15,000 an hour, which kept the log to 3.5 hours. A line
 * bound to no read (`busy`) is written at once.
 */
export function slowReadsOnly(write: TimingReport): TimingReport {
  const held = new Map<unknown, Parameters<TimingReport>[]>()
  return (phase, facts) => {
    const id = facts['id']
    if (id === undefined) return write(phase, facts)
    const lines = held.get(id) ?? []
    lines.push([phase, facts])
    held.set(id, lines)
    if (held.size > READS_HELD_AT_MOST) held.delete(held.keys().next().value)
    if (phase !== 'release') return
    held.delete(id)
    const enqueued = lines.find(([one]) => one === 'enqueue')?.[1]['atUs']
    const released = facts['atUs']
    const slow =
      typeof enqueued !== 'number' ||
      typeof released !== 'number' ||
      released - enqueued >= A_SLOW_WINDOW_READ_US
    if (slow || lines.some(([one]) => one === 'cancel'))
      for (const [one, its] of lines) write(one, its)
  }
}

export function startWindowReader(file: string): WindowStoreReader {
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
        ? slowReadsOnly((phase, facts) =>
            logDebug('window-reader-timing', phase, { pid: process.pid, workerId, ...facts }),
          )
        : undefined,
    )
  })
}
