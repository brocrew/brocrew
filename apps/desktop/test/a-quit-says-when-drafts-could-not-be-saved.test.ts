import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, saved: unknown) => Promise<void>>(),
  answers: [] as (() => number | Promise<number>)[],
  shown: [] as unknown[],
}))
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {
    showMessageBox: async (options: unknown) => {
      electron.shown.push(options)
      return { response: await electron.answers.shift()!() }
    },
  },
  ipcMain: {
    on: () => {},
    handle: (channel: string, run: (event: unknown, saved: unknown) => Promise<void>) =>
      electron.handlers.set(channel, run),
  },
}))
import { createAppDrafts } from '../src/main/app-drafts'
import { createAppLifetime } from '../src/main/app-lifetime'
import { LAUNCHER_SLOT } from '../src/shared/saved-drafts'
import { deferred } from './helpers/quit-open-list-cases'

const draft = { slot: LAUNCHER_SLOT, text: 'the last words typed', attached: [] }

beforeEach(() => {
  electron.handlers.clear()
  electron.answers.length = 0
  electron.shown.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

async function aQuitWhoseDraftsFail(code: string, updating = false) {
  let failing = true
  const kept: unknown[] = []
  const drafts = createAppDrafts()
  drafts.register({
    open: true,
    read: () => ({ drafts: kept }),
    persist: async (packet) => {
      if (failing) throw Object.assign(new Error('not written'), { code })
      kept.push(...packet.drafts)
      return 'saved'
    },
  })
  await electron.handlers.get('app:save-drafts')!({}, { drafts: [draft] })
  const closed = deferred()
  const lifetime = createAppLifetime({
    announceClosing: () => {},
    stopArchiveWork: () => {},
    closeAllSessions: async () => {},
    keepUnsentDrafts: drafts.theLastDraftSaves,
    quitGivenUp: (error) => void drafts.askAboutUnsavedDrafts(error, quit, updating),
    drainArchiveWork: async () => {},
    closeDatabase: () => {},
    quit: () => closed.resolve(),
    exit: () => {},
    armLastResort: () => {},
    now: () => 0,
    log: () => {},
  })
  const quit = () => lifetime.beforeQuit({ preventDefault: () => {} })
  return {
    quit,
    closed: closed.promise,
    kept,
    makeRoom: () => {
      failing = false
    },
  }
}

it('says the drafts were not saved, and closes once a further try saves them', async () => {
  const app = await aQuitWhoseDraftsFail('SQLITE_FULL')
  electron.answers.push(
    () => 0,
    () => {
      app.makeRoom()
      return 0
    },
  )
  app.quit()
  await app.closed
  expect(electron.shown).toHaveLength(2)
  expect(electron.shown[0]).toMatchObject({
    message: "BroCrew couldn't save your unsent drafts",
    detail: 'The disk may be full.',
    buttons: ['Try again', 'Quit without saving'],
    defaultId: 0,
    cancelId: 0,
  })
  expect(app.kept).toEqual([draft])
})

it('closes without the drafts when the person says so', async () => {
  const app = await aQuitWhoseDraftsFail('ENOSPC')
  electron.answers.push(() => 1)
  app.quit()
  await app.closed
  expect(electron.shown).toHaveLength(1)
  expect(app.kept).toEqual([])
})

it('says the second choice updates, when the quit is for an update', async () => {
  const app = await aQuitWhoseDraftsFail('SQLITE_BUSY', true)
  electron.answers.push(() => 1)
  app.quit()
  await app.closed
  expect(electron.shown[0]).toMatchObject({ buttons: ['Try again', 'Update without saving'] })
})

it('names a full disk only when the save failed for that', async () => {
  const app = await aQuitWhoseDraftsFail('EACCES')
  electron.answers.push(() => 1)
  app.quit()
  await app.closed
  expect(electron.shown[0]).not.toHaveProperty('detail')
})

it('shows one message however often the person quits meanwhile', async () => {
  const app = await aQuitWhoseDraftsFail('SQLITE_FULL')
  const answer = deferred()
  electron.answers.push(() => answer.promise.then(() => 1))
  app.quit()
  await vi.waitFor(() => expect(electron.shown).toHaveLength(1))
  app.quit()
  await new Promise((resolve) => setImmediate(resolve))
  expect(electron.shown).toHaveLength(1)
  answer.resolve()
  await app.closed
})
