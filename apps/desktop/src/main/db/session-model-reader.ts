import type { Worker } from 'node:worker_threads'
import type { ModelLinkReader, UnrecordedLaunch } from '../database/session-models'

type Reply = { launches: UnrecordedLaunch[] } | { failed: string }

/**
 * Reads the launches of the once-only model link in a worker that lives for one read, so the
 * ledger read never holds the main thread. `close` stops a read in flight and settles once the
 * worker has exited, so none of its database connections outlives a quit.
 */
export function modelLinkReaderIn(start: () => Worker): ModelLinkReader {
  let reading: Worker | undefined
  return {
    read: () =>
      new Promise((resolve, reject) => {
        const worker = start()
        reading = worker
        let replied = false
        worker.once('message', (reply: Reply) => {
          replied = true
          if ('launches' in reply) resolve(reply.launches)
          else reject(new Error(`the model link could not read the ledger: ${reply.failed}`))
        })
        worker.once('error', reject)
        worker.once('exit', () => {
          reading = undefined
          if (!replied) reject(new Error('the model link read stopped before it answered'))
        })
      }),
    close: async () => {
      await reading?.terminate()
    },
  }
}
