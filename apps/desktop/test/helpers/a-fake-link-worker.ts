import { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import { vi } from 'vitest'

/** How a worker that was started to read the model link's ledger fails. */
export type LinkWorkerFailure = 'never answers' | 'errors' | 'exits without a message'

export const LINK_WORKER_FAILURES: readonly LinkWorkerFailure[] = [
  'never answers',
  'errors',
  'exits without a message',
]

/** A stand-in worker that fails the way `how` says; one that never answers exits once asked to stop. */
export function aFakeLinkWorker(how: LinkWorkerFailure) {
  const worker = new EventEmitter()
  const exited = vi.fn()
  worker.once('exit', exited)
  const start = (stop: Int32Array): Worker => {
    if (how === 'errors') setTimeout(() => worker.emit('error', new Error('fictional failure')), 10)
    if (how !== 'never answers') setTimeout(() => worker.emit('exit', 1), 10)
    else {
      const looking = setInterval(() => {
        if (Atomics.load(stop, 0) === 0) return
        clearInterval(looking)
        worker.emit('exit', 0)
      }, 5)
    }
    return worker as unknown as Worker
  }
  return { start, exited }
}
