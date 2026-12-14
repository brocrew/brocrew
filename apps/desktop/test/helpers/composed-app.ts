import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import type { RuntimeHostWiring } from '../../src/main/runtime-host-composition'
import { MainThreadWork } from '../../src/main/stall-watch'

/**
 * What a test needs to run the app's own composition. The test mocks `electron` with
 * {@link electronStandIn}: no window, no worker, and a scratch data folder for the app's own.
 */
let userData = ''
const quitting: (() => void)[] = []

export const electronStandIn = {
  app: {
    isPackaged: false,
    getPath: () => userData,
    getAppPath: () => userData,
    getVersion: () => '0.0.0',
    once: (_event: string, then: () => void) => quitting.push(then),
    on: () => {},
    commandLine: { hasSwitch: () => false, getSwitchValue: () => '', appendSwitch: () => {} },
  },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => {}, on: () => {}, removeHandler: () => {} },
  shell: {},
}

/** A migrated database in a fresh data folder, which is also the home the app reads. */
export function openScratchApp(): { database: AppDatabase; folder: string; close: () => void } {
  const folder = mkdtempSync(join(tmpdir(), 'brocrew-composed-'))
  userData = folder
  vi.stubEnv('HOME', folder)
  const database = openDatabase(join(folder, 'brocrew.sqlite'))
  applyMigrations(database, fileURLToPath(new URL('../../src/main/db/migrations', import.meta.url)))
  return {
    database,
    folder,
    close: () => {
      quitting.splice(0).forEach((then) => then())
      database.close()
      vi.unstubAllEnvs()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

/** What the app's start gives composition, with nothing behind it. */
export const wiringOver = (database: AppDatabase): RuntimeHostWiring => ({
  firstWindowLoad: new Promise<void>(() => {}),
  firstListAccepted: new Promise<void>(() => {}),
  mainThreadWork: new MainThreadWork(),
  pluginController: {
    receiveMessages: vi.fn(),
  } as unknown as RuntimeHostWiring['pluginController'],
  pluginSupervisor: {} as RuntimeHostWiring['pluginSupervisor'],
  windowChangeNotices: {
    announce: () => {},
  } as unknown as RuntimeHostWiring['windowChangeNotices'],
  waitingCountMoved: () => {},
  migrationsAppliedOrNull: () => null,
  themes: () => null,
  soleAtThisLaunch: () => true,
  databaseClosed: () => !database.open,
  keepDraftLookups: () => {},
})
