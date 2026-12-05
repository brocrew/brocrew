import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { composeRuntimeHost, type RuntimeHostWiring } from '../src/main/runtime-host-composition'
import { MainThreadWork } from '../src/main/stall-watch'

/** Electron as composition reads it, over a scratch data folder. No window, no worker. */
const electron = vi.hoisted(() => ({ userData: '', quitting: [] as (() => void)[] }))
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => electron.userData,
    getAppPath: () => electron.userData,
    getVersion: () => '0.0.0',
    once: (_event: string, then: () => void) => electron.quitting.push(then),
    on: () => {},
    commandLine: { hasSwitch: () => false, getSwitchValue: () => '', appendSwitch: () => {} },
  },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => {}, on: () => {}, removeHandler: () => {} },
  shell: {},
}))
vi.mock('../src/main/db/start-window-reader', () => ({ startWindowReader: () => undefined }))
vi.mock('../src/main/db/start-limits-reader', () => ({ startLimitsReader: () => undefined }))

const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
let database: AppDatabase

beforeEach(() => {
  electron.userData = mkdtempSync(join(tmpdir(), 'brocrew-start-'))
  vi.stubEnv('HOME', electron.userData)
  database = openDatabase(join(electron.userData, 'brocrew.sqlite'))
  applyMigrations(database, migrations)
})

afterEach(() => {
  electron.quitting.splice(0).forEach((then) => then())
  database.close()
  vi.unstubAllEnvs()
  rmSync(electron.userData, { recursive: true, force: true })
})

const wiring: RuntimeHostWiring = {
  drafts: { read: () => ({}) as never },
  firstWindowLoad: new Promise<void>(() => {}),
  mainThreadWork: new MainThreadWork(),
  pluginController: {} as RuntimeHostWiring['pluginController'],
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
}

it('a conversation recorded with no connection is linked before the app starts anything', async () => {
  const store = createSessionStore(database)
  for (const provider of ['claude', 'codex'] as const)
    store.create({
      id: `fictional-older-${provider}`,
      provider,
      cwd: electron.userData,
      approvalMode: 'ask',
      profileId: 'fern',
    })
  expect(store.connectionOf('fictional-older-claude')).toBeNull()

  const host = await composeRuntimeHost(database, wiring)

  expect(store.connectionOf('fictional-older-claude')).toBe('claude:sign-in')
  expect(store.connectionOf('fictional-older-codex')).toBe('codex:sign-in')
  await host.closeAll()
})
