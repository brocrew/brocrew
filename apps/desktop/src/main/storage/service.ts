import type { Worker } from 'node:worker_threads'
import type {
  StorageError,
  StorageLocation,
  StorageOverview,
  StorageDirectory,
} from '../../shared/storage'
import type { StorageRoots } from './accounting'
import { storageFreeBytes } from './overview'

export type StorageRequest =
  | { readonly kind: 'measure' }
  | { readonly kind: 'children'; readonly location: StorageLocation }
  | { readonly kind: 'reveal'; readonly location?: StorageLocation }
/** The tool caches card's read, which walks other tools' folders beside the person's own reads. */
export function isToolCachesRead(request: StorageRequest): boolean {
  return request.kind === 'children' && request.location.part === 'tool-caches'
}
type StorageReply = StorageOverview | StorageDirectory | { readonly path: string }
/** A worker that reports no progress for this long is judged stalled; a slow walk that keeps reporting is not. */
const STORAGE_STALL_TIMEOUT = 15_000

interface StorageWorker {
  once(...args: Parameters<Worker['once']>): void
  on(...args: Parameters<Worker['on']>): void
  terminate: Worker['terminate']
}
export type StorageWorkerFactory = (roots: StorageRoots, request: StorageRequest) => StorageWorker
type Result = { ok: true; value: StorageReply } | { ok: false; error: StorageError }
type WorkerMessage = Result | { progress: true }

/**
 * The person's own reads have two permits; the tool caches read has its own one, so a long walk of
 * other tools' folders never makes a person's click say busy.
 *
 * Permits stay held until worker exit, including after cancellation and stalls. A request fails with
 * `limit` only when its worker reports no progress for `stall` milliseconds; a slow walk that keeps
 * reporting is left to finish, and a worker that exits is handled by its exit event.
 */
export class StorageService {
  private readonly active = new Set<() => void>()
  private readonly background = new Set<() => void>()
  private closed = false
  constructor(
    private readonly roots: StorageRoots,
    private readonly start: StorageWorkerFactory,
    private readonly stall = STORAGE_STALL_TIMEOUT,
  ) {}

  freeSpace(): Promise<number | null> {
    return storageFreeBytes(this.roots.data)
  }

  run(request: StorageRequest, signal?: AbortSignal): Promise<Result> {
    if (this.closed || signal?.aborted) return Promise.resolve({ ok: false, error: 'cancelled' })
    const toolCaches = isToolCachesRead(request)
    const permits = toolCaches ? this.background : this.active
    if (permits.size >= (toolCaches ? 1 : 2)) return Promise.resolve({ ok: false, error: 'busy' })
    return new Promise((resolve) => {
      let worker: StorageWorker
      try {
        worker = this.start(this.roots, request)
      } catch {
        resolve({ ok: false, error: 'unavailable' })
        return
      }
      let settled = false
      let stopping = false
      const finish = (result: Result): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        resolve(result)
      }
      const stop = (): void => {
        if (stopping) return
        stopping = true
        void worker.terminate().catch(() => {})
      }
      const abort = (): void => {
        finish({ ok: false, error: 'cancelled' })
        stop()
      }
      const stalled = (): void => {
        finish({ ok: false, error: 'limit' })
        stop()
      }
      let timer = setTimeout(stalled, this.stall)
      permits.add(abort)
      worker.on('message', (message: WorkerMessage) => {
        if ('progress' in message) {
          if (settled) return
          clearTimeout(timer)
          timer = setTimeout(stalled, this.stall)
          return
        }
        finish(message)
        stop()
      })
      worker.once('error', () => {
        finish({ ok: false, error: 'unavailable' })
        stop()
      })
      worker.once('exit', () => {
        permits.delete(abort)
        finish({ ok: false, error: 'unavailable' })
      })
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
    })
  }

  close(): void {
    this.closed = true
    for (const abort of [...this.active, ...this.background]) abort()
  }
}
