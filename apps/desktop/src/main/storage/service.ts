import type { Worker } from 'node:worker_threads'
import type {
  KeptWhy,
  StorageError,
  StorageLocation,
  StorageOverview,
  StorageDirectory,
} from '../../shared/storage'
import type { StorageRoots } from './accounting'
import { diskNearlyFull, macRoom } from './disk-room'
import { plainFreeBytes, storageFreeBytes } from './overview'
import type { checkOwnFolderForTrash, ConversationFolder, OwnFolderSeen } from './own-folders'

export type StorageRequest =
  | { readonly kind: 'measure' }
  | { readonly kind: 'children'; readonly location: StorageLocation }
  | { readonly kind: 'reveal'; readonly location?: StorageLocation }
  | { readonly kind: 'own-folders'; readonly conversations: readonly ConversationFolder[] }
  | { readonly kind: 'unsaved-in-own-folders'; readonly folders: readonly OwnFolderSeen[] }
  | {
      readonly kind: 'check-own-folder-for-trash'
      readonly folder: OwnFolderSeen
      readonly unsaved: KeptWhy | null
      readonly conversations: readonly ConversationFolder[]
    }
/** The tool caches card's read, which uses the tool-cache sizing budget. */
export function isToolCachesRead(request: StorageRequest): boolean {
  return request.kind === 'children' && request.location.part === 'tool-caches'
}
type StorageReply =
  | StorageOverview
  | StorageDirectory
  | { readonly path: string }
  | readonly OwnFolderSeen[]
  | readonly (KeptWhy | null)[]
  | ReturnType<typeof checkOwnFolderForTrash>
  | null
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
 * Storage reads share two worker permits.
 *
 * Permits stay held until worker exit, including after cancellation and stalls. A request fails with
 * `limit` only when its worker reports no progress for `stall` milliseconds; a slow walk that keeps
 * reporting is left to finish, and a worker that exits is handled by its exit event.
 */
export class StorageService {
  private readonly active = new Set<() => void>()
  private closed = false
  constructor(
    private readonly roots: StorageRoots,
    private readonly start: StorageWorkerFactory,
    private readonly stall = STORAGE_STALL_TIMEOUT,
  ) {}

  /**
   * A service with permits of its own, for reads that ask Git and the computer's list of open files:
   * those say nothing until they answer, and must not keep the page's other reads waiting.
   */
  beside(stall: number): StorageService {
    return new StorageService(this.roots, this.start, stall)
  }

  freeSpace(): Promise<number | null> {
    return storageFreeBytes(this.roots.data)
  }

  nearlyFull(): Promise<boolean | null> {
    return diskNearlyFull(
      () => plainFreeBytes(this.roots.data),
      () => macRoom(this.roots.data),
    )
  }

  run(request: StorageRequest, signal?: AbortSignal): Promise<Result> {
    if (this.closed || signal?.aborted) return Promise.resolve({ ok: false, error: 'cancelled' })
    if (this.active.size >= 2) return Promise.resolve({ ok: false, error: 'busy' })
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
      this.active.add(abort)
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
        this.active.delete(abort)
        finish({ ok: false, error: 'unavailable' })
      })
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
    })
  }

  close(): void {
    this.closed = true
    for (const abort of this.active) abort()
  }
}
