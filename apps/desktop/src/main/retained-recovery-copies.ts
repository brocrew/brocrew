import { app } from 'electron'
import { RECOVERY_RETENTION_CHANNELS } from '../shared/recovery-retention'
import { ipcMain } from './app-ipc'
import type { HostGateVerdict } from './one-host-gate'
import {
  prune,
  recordSuccessfulStart,
  retainedCopyInfo,
  deleteRetainedCopy,
} from './recovery/checkpoint'
import type { BuildMigration } from './recovery/database-facts'
import { StorageFailure } from './storage/engine'

export function createRetainedRecoveryCopies(
  theBuildsMigrations: () => readonly BuildMigration[],
  ownership: () => HostGateVerdict,
) {
  let recoveryMaintenance: Promise<unknown> = Promise.resolve()
  let recoveryStartSucceeded = false
  let recoveryStartRecorded: Promise<void> | undefined
  function withRecoveryCopies<T>(work: () => Promise<T>): Promise<T> {
    const next = recoveryMaintenance.then(work)
    recoveryMaintenance = next.catch(() => undefined)
    return next
  }

  function recordOpened(): void {
    recoveryStartRecorded = withRecoveryCopies(() =>
      recordSuccessfulStart(app.getPath('userData'), theBuildsMigrations(), {
        ownership: ownership(),
        currentAppVersion: app.getVersion(),
      }),
    )
    void recoveryStartRecorded.catch((error) =>
      console.warn('BroCrew could not record its successful start:', error),
    )
  }

  async function startSucceeded(): Promise<void> {
    recoveryStartSucceeded = true
    return withRecoveryCopies(async () => {
      try {
        await recoveryStartRecorded
        const removed = await prune(app.getPath('userData'), theBuildsMigrations(), {
          ownership: ownership(),
          currentAppVersion: app.getVersion(),
        })
        if (removed.length > 0) {
          console.info(`BroCrew let go of ${String(removed.length)} old recovery copies`)
        }
      } catch (error) {
        console.warn('BroCrew could not let go of its old recovery copies:', error)
      }
    })
  }

  function pruneBackups(): Promise<number> {
    return withRecoveryCopies(async () => {
      if (!recoveryStartSucceeded || ownership() !== 'sole') throw new StorageFailure('unavailable')
      let failed = false
      const removed = await prune(app.getPath('userData'), theBuildsMigrations(), {
        ownership: 'sole',
        currentAppVersion: app.getVersion(),
        warn: (line) => {
          failed = true
          console.warn(line)
        },
      })
      if (failed) throw new StorageFailure('unavailable')
      return removed.length
    })
  }

  function registerRetentionIpc(): void {
    ipcMain.handle(RECOVERY_RETENTION_CHANNELS.read, () =>
      withRecoveryCopies(() =>
        retainedCopyInfo(app.getPath('userData'), theBuildsMigrations(), {
          ownership: ownership(),
          currentAppVersion: app.getVersion(),
        }),
      ),
    )
    ipcMain.handle(RECOVERY_RETENTION_CHANNELS.delete, (_event, id: unknown) =>
      withRecoveryCopies(async () => {
        if (
          !recoveryStartSucceeded ||
          typeof id !== 'string' ||
          !(await deleteRetainedCopy(app.getPath('userData'), theBuildsMigrations(), id, {
            ownership: ownership(),
            currentAppVersion: app.getVersion(),
          }))
        )
          throw new Error('The recovery copy could not be deleted.')
      }),
    )
  }

  return { withRecoveryCopies, recordOpened, startSucceeded, pruneBackups, registerRetentionIpc }
}
