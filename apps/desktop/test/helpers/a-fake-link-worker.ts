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

/** A stand-in worker that fails the way `how` says, and exits when it is terminated. */
export function aFakeLinkWorker(how: LinkWorkerFailure) {
  const worker = new EventEmitter() as EventEmitter & { terminate: ReturnType<typeof vi.fn> }
  worker.terminate = vi.fn(async () => {
    worker.emit('exit', 1)
    return 1
  })
  if (how === 'errors') setTimeout(() => worker.emit('error', new Error('fictional failure')), 10)
  if (how === 'exits without a message') setTimeout(() => worker.emit('exit', 1), 10)
  return { worker: worker as unknown as Worker, terminate: worker.terminate }
}
