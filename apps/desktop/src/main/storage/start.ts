import type { Worker } from 'node:worker_threads'
import { app, session, shell, type IpcMain } from 'electron'
import type { AppDatabase } from '../db/connection'
import { clearTempFilesDaily } from '../temp-files/daily'
import { clearHttpCache } from './cache'
import { storageRoots, storageScope } from './host-roots'
import { registerStorageIpc, type StorageActions } from './ipc'
import { ownFoldersOf } from './own-folders-in-the-app'
import { StorageService } from './service'

/** Storage for the app's windows: what is in each folder and what can go, with the daily clearing. */
export function startStorage(
  ipc: Pick<IpcMain, 'handle' | 'removeHandler'>,
  from: Pick<StorageActions, 'pruneBackups' | 'isAppWindow'> & {
    readonly startWorker: (workerData: object) => Worker
    readonly hidden: boolean
    readonly plugins: string | null | undefined
    readonly db: () => AppDatabase | null
    readonly host: { workInFlight(): Iterable<string> }
  },
): () => void {
  const data = app.getPath('userData')
  const appData = from.hidden ? null : app.getPath('appData')
  const home = app.getPath('home')
  const storage = new StorageService(
    storageRoots(data, from.plugins, appData, session.defaultSession.storagePath, home),
    (roots, request) => {
      const isHere = request.kind === 'reveal' && request.location?.part !== 'other-workspaces'
      const now = isHere ? roots : storageScope(roots, appData, home)
      return from.startWorker({ roots: now, request })
    },
  )
  const tempFiles = clearTempFilesDaily(data, (maintenance) => from.startWorker({ maintenance }))
  const stopCalls = registerStorageIpc(ipc, storage, {
    keptTempFiles: tempFiles.kept,
    reveal: (path) => shell.showItemInFolder(path),
    clearCache: () => clearHttpCache(storage, () => session.defaultSession.clearCache()),
    pruneBackups: from.pruneBackups,
    ownFolders: ownFoldersOf(data, from.db, from.host, shell),
    isAppWindow: from.isAppWindow,
  })
  return () => {
    tempFiles.stop()
    stopCalls()
  }
}
