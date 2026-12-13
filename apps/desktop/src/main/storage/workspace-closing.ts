import type { Worker, WorkerOptions } from 'node:worker_threads'
import type { AppDatabase } from '../db/connection'

type CloseReply = { ready: true } | { ok: true } | { ok: false; error: string }

/** Keep a second WAL connection open so closing the main writer cannot checkpoint the log. */
export function closeWorkspaceDatabase(
  database: AppDatabase,
  start: (options: WorkerOptions) => Worker,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const closeWithoutWorker = (failure: unknown): void => {
      console.warn('BroCrew could not start its database checkpoint worker:', failure)
      try {
        // SQLite settles the WAL on the last connection's close.
        database.close()
        resolve()
      } catch (error) {
        reject(error)
      }
    }
    let worker: Worker
    try {
      worker = start({
        workerData: { maintenance: { kind: 'close', file: database.name } },
        resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
      })
    } catch (error) {
      closeWithoutWorker(error)
      return
    }
    let ready = false
    let finished = false
    let problem: unknown
    worker.on('message', (reply: CloseReply) => {
      if ('ready' in reply) {
        ready = true
        try {
          database.close()
        } catch (error) {
          problem = error
        }
        try {
          worker.postMessage({ checkpoint: problem === undefined })
        } catch (error) {
          problem ??= error
        }
      } else if (reply.ok) finished = true
      else problem ??= new Error(reply.error)
    })
    worker.once('error', (error) => {
      problem ??= error
    })
    worker.once('exit', (code) => {
      const failure =
        problem ?? new Error('The database checkpoint worker exited before finishing.')
      if (!ready) closeWithoutWorker(failure)
      else if (problem !== undefined || code !== 0 || !finished) reject(failure)
      else resolve()
    })
  })
}
