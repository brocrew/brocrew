import type { Worker } from 'node:worker_threads'
import type { ModelLinkReader, UnrecordedLaunch } from '../database/session-models'

type Reply = { launches: UnrecordedLaunch[] } | { failed: string }

/**
 * Reads the launches of the once-only model link in a worker that lives for one read, so the
 * ledger read never holds the main thread. `close` asks a read in flight to stop and settles once
 * its worker has exited, so none of its database connections outlives a quit. The worker sees the
 * ask between two conversations: ending it inside a SQLite call would take the whole app down.
 */
export function modelLinkReaderIn(start: (stop: Int32Array) => Worker): ModelLinkReader {
  const stop = new Int32Array(new SharedArrayBuffer(4))
  let exited: Promise<void> | undefined
  return {
    read: () =>
      new Promise((resolve, reject) => {
        const worker = start(stop)
        exited = new Promise((gone) => worker.once('exit', () => gone()))
        let replied = false
        worker.once('message', (reply: Reply) => {
          replied = true
          if ('launches' in reply) resolve(reply.launches)
          else reject(new Error(`the model link could not read the ledger: ${reply.failed}`))
        })
        worker.once('error', reject)
        worker.once('exit', () => {
          if (!replied) reject(new Error('the model link read stopped before it answered'))
        })
      }),
    close: async () => {
      Atomics.store(stop, 0, 1)
      await exited
    },
  }
}
