import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'
import {
  STORAGE_CHANNELS,
  isStorageLocation,
  type CacheClearReply,
  type CacheClearState,
  type KeptWhy,
  type PruneReply,
  type StorageAction,
  type StorageDirectory,
  type StorageLocation,
  type StorageOverview,
} from '../../shared/storage'
import { failedOverview } from './overview'
import { storageReason } from './failure'
import { isToolCachesRead, type StorageService, type StorageRequest } from './service'
import { installSessionRelease } from '../window-navigation'
import { OWN_FOLDERS_STALL_MS, type OwnFoldersInTheApp } from './own-folders-in-the-app'

export interface StorageActions {
  readonly reveal: (path: string) => void
  /** Electron's HTTP cache API preserves cookies, sessions, files, plugins and recovery copies. */
  readonly clearCache: () => Promise<void>
  readonly pruneBackups: () => Promise<number>
  /** What the last clearing of the temp folder kept, by name. */
  readonly keptTempFiles?: () => ReadonlyMap<string, KeptWhy>
  /** Agents' own folders, and moving them to the Trash. */
  readonly ownFolders?: OwnFoldersInTheApp
  readonly isAppWindow: (event: IpcMainInvokeEvent) => boolean
}

export function registerStorageIpc(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  service: StorageService,
  actions: StorageActions,
): () => void {
  const running = new Map<WebContents, Map<string, AbortController>>()
  const watched = new Map<WebContents, () => void>()
  let clearing = false
  let closed = false
  let nextCacheClear = 0
  let cacheClear: CacheClearState | null = null
  const cacheObservers = new Map<WebContents, { subscriptions: Set<number>; release: () => void }>()
  const publishCacheClear = (state: CacheClearState): void => {
    cacheClear = state
    if (closed) return
    for (const [sender, observer] of cacheObservers) {
      try {
        if (!sender.isDestroyed()) sender.send(STORAGE_CHANNELS.cacheClearChanged, state)
      } catch {
        observer.release()
      }
    }
  }
  ipc.handle(STORAGE_CHANNELS.watchCacheClear, (event, subscription: number) => {
    if (closed || !actions.isAppWindow(event)) throw new Error('Storage is unavailable.')
    const sender = event.sender
    let observer = cacheObservers.get(sender)
    if (!observer) {
      const release = (): void => {
        sender.removeListener('did-navigate', release)
        sender.removeListener('render-process-gone', release)
        sender.removeListener('destroyed', release)
        cacheObservers.delete(sender)
      }
      installSessionRelease(sender, release)
      observer = { subscriptions: new Set(), release }
      cacheObservers.set(sender, observer)
    }
    observer.subscriptions.add(subscription)
    return cacheClear
  })
  ipc.handle(STORAGE_CHANNELS.unwatchCacheClear, (event, subscription: number) => {
    const observer = cacheObservers.get(event.sender)
    observer?.subscriptions.delete(subscription)
    if (observer?.subscriptions.size === 0) observer.release()
  })
  const invalid = (): StorageAction => ({ ok: false, error: 'invalid-location' })
  const read = async (event: IpcMainInvokeEvent, request: StorageRequest, from = service) => {
    // The tool caches card reads beside the folder panel; neither cancels the other.
    const lane = isToolCachesRead(request) ? 'tool-caches' : request.kind
    if (closed || !actions.isAppWindow(event))
      return { ok: false as const, error: 'unavailable' as const }
    const sender = event.sender
    if (!watched.has(sender)) {
      const abort = (): void => {
        for (const controller of running.get(sender)?.values() ?? []) controller.abort()
        running.delete(sender)
      }
      const destroyed = (): void => {
        abort()
        watched.get(sender)?.()
        watched.delete(sender)
      }
      installSessionRelease(sender, abort)
      sender.once('destroyed', destroyed)
      watched.set(sender, () => {
        sender.removeListener('did-navigate', abort)
        sender.removeListener('render-process-gone', abort)
        sender.removeListener('destroyed', abort)
        sender.removeListener('destroyed', destroyed)
      })
    }
    const requests = running.get(sender) ?? new Map<string, AbortController>()
    requests.get(lane)?.abort()
    const controller = new AbortController()
    requests.set(lane, controller)
    running.set(sender, requests)
    try {
      return await from.run(request, controller.signal)
    } finally {
      if (requests.get(lane) === controller) requests.delete(lane)
      if (requests.size === 0) running.delete(sender)
    }
  }
  // A page that comes back while its tool caches are still being read joins that read.
  const toolCacheReads = new Map<WebContents, ReturnType<typeof read>>()
  const readToolCaches = (event: IpcMainInvokeEvent, request: StorageRequest) => {
    const joined = toolCacheReads.get(event.sender)
    if (joined) return joined
    const reading = read(event, request).finally(() => toolCacheReads.delete(event.sender))
    toolCacheReads.set(event.sender, reading)
    return reading
  }
  ipc.handle(STORAGE_CHANNELS.freeSpace, (event) =>
    closed || !actions.isAppWindow(event) ? null : service.freeSpace(),
  )
  ipc.handle(STORAGE_CHANNELS.nearlyFull, (event) =>
    closed || !actions.isAppWindow(event) ? false : service.nearlyFull(),
  )
  ipc.handle(STORAGE_CHANNELS.measure, async (event): Promise<StorageOverview> => {
    const result = await read(event, { kind: 'measure' })
    if (!result.ok) return failedOverview(result.error)
    const overview = result.value as StorageOverview
    const kept = actions.keptTempFiles?.().size ?? 0
    if (kept === 0) return overview
    return {
      ...overview,
      parts: overview.parts.map((part) => (part.id === 'temp-files' ? { ...part, kept } : part)),
    }
  })
  ipc.handle(
    STORAGE_CHANNELS.children,
    async (event, location: unknown): Promise<StorageDirectory> => {
      const safe = isStorageLocation(location)
      const fallback: StorageDirectory = {
        location: safe ? location : { part: 'workspace', segments: [] },
        entries: [],
        smallerCount: 0,
        smallerBytes: 0,
        totalBytes: 0,
        partial: true,
        error: 'invalid-location',
      }
      if (!safe) return fallback
      const request: StorageRequest = { kind: 'children', location }
      const joins = isToolCachesRead(request) && location.segments.length === 0
      const result = await (joins ? readToolCaches : read)(event, request)
      if (!result.ok) return { ...fallback, error: result.error }
      const directory = result.value as StorageDirectory
      if (location.part !== 'temp-files' || location.segments.length > 0) return directory
      const kept = actions.keptTempFiles?.()
      return {
        ...directory,
        entries: directory.entries.map((entry) => {
          const why = kept?.get(entry.name)
          return why === undefined ? entry : { ...entry, kept: why }
        }),
      }
    },
  )
  ipc.handle(STORAGE_CHANNELS.reveal, async (event, location: unknown): Promise<StorageAction> => {
    if (location !== undefined && !isStorageLocation(location)) return invalid()
    const result = await read(event, {
      kind: 'reveal',
      location: location as StorageLocation | undefined,
    })
    if (!result.ok) return result
    if (closed || event.sender.isDestroyed() || !actions.isAppWindow(event))
      return { ok: false, error: 'cancelled' }
    try {
      actions.reveal((result.value as { path: string }).path)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: storageReason(error) }
    }
  })
  ipc.handle(STORAGE_CHANNELS.clearCache, async (event): Promise<CacheClearReply> => {
    if (closed || !actions.isAppWindow(event)) return { ok: false, error: 'unavailable' }
    if (clearing) return { ok: false, error: 'busy' }
    clearing = true
    const id = ++nextCacheClear
    publishCacheClear({ id, status: 'clearing' })
    let timer: ReturnType<typeof setTimeout> | undefined
    const pending = Promise.resolve()
      .then(() => actions.clearCache())
      .then(
        (): CacheClearState => ({ id, status: 'complete' }),
        (error: unknown): CacheClearState => ({
          id,
          status: 'failed',
          error: storageReason(error),
        }),
      )
      .then((state) => {
        clearing = false
        publishCacheClear(state)
        return state
      })
    try {
      const operation = await Promise.race([
        pending,
        new Promise<CacheClearState>((resolve) => {
          timer = setTimeout(() => {
            const state: CacheClearState = { id, status: 'pending' }
            publishCacheClear(state)
            resolve(state)
          }, 15_000)
        }),
      ])
      return { ok: true, operation }
    } finally {
      clearTimeout(timer)
    }
  })
  ipc.handle(STORAGE_CHANNELS.pruneBackups, async (event): Promise<PruneReply> => {
    if (closed || !actions.isAppWindow(event)) return { ok: false, error: 'unavailable' }
    if (clearing) return { ok: false, error: 'busy' }
    clearing = true
    try {
      return { ok: true, removed: await actions.pruneBackups() }
    } catch (error) {
      return { ok: false, error: storageReason(error) }
    } finally {
      clearing = false
    }
  })
  const { ownFolders } = actions
  const slow = ownFolders && service.beside(OWN_FOLDERS_STALL_MS)
  if (ownFolders) {
    const asked = (event: IpcMainInvokeEvent) => (request: StorageRequest) =>
      read(event, request, slow)
    ipc.handle(STORAGE_CHANNELS.ownFolders, (event) => ownFolders.list(asked(event)))
    ipc.handle(STORAGE_CHANNELS.checkOwnFolders, (event, ids: unknown) =>
      ownFolders.check(ids, asked(event)),
    )
    ipc.handle(STORAGE_CHANNELS.trashOwnFolders, (event, ids: unknown) =>
      ownFolders.trash(ids, asked(event)),
    )
  }
  return () => {
    closed = true
    slow?.close()
    for (const observer of cacheObservers.values()) observer.release()
    service.close()
    for (const unwatch of watched.values()) unwatch()
    watched.clear()
    running.clear()
    for (const channel of Object.values(STORAGE_CHANNELS)) ipc.removeHandler(channel)
  }
}
