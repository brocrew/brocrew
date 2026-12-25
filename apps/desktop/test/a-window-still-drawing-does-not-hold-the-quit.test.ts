import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { transformWithEsbuild } from 'vite'
import { afterEach, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { createSqliteDraftStorage } from '../src/main/database/sqlite/workspace/drafts'
import { createDraftWriter, requestLastDraftSaves } from '../src/main/drafts-file'
import { restoreSavedDrafts } from '../src/main/saved-drafts'
import { LAST_DRAFT_SAVE_CHANNEL, LAUNCHER_SLOT } from '../src/shared/saved-drafts'
import { bodyAfter } from './lib/main-index-source'

const APP_DRAFTS = readFileSync(new URL('../src/main/app-drafts.ts', import.meta.url), 'utf8')

let folder: string | undefined
let database: AppDatabase | undefined
afterEach(() => {
  if (database?.open) database.close()
  if (folder) rmSync(folder, { recursive: true, force: true })
})

/**
 * Main's own pieces, as the draft lifetime uses them: the door a window reads its saved drafts through, the
 * door it says it is listening through, and the quit's step that asks every window that said so.
 */
async function mainsDraftDoors(window: unknown) {
  folder = mkdtempSync(join(tmpdir(), 'drawing-quit-'))
  database = openDatabase(join(folder, 'drafts.sqlite'))
  database.exec('CREATE TABLE draft (slot TEXT PRIMARY KEY, entry TEXT NOT NULL)')
  const drafts = createSqliteDraftStorage(database)
  const writer = createDraftWriter(drafts)
  const source = `
const savedDrafts = () => {${bodyAfter("ipcMain.handle('app:saved-drafts', () =>", APP_DRAFTS)}}
const answersTheLastSave = (event) => {${bodyAfter("ipcMain.on('app:answers-last-draft-save', (event) =>", APP_DRAFTS)}}
async function theLastDraftSaves() {${bodyAfter('async function theLastDraftSaves(): Promise<void>', APP_DRAFTS)}}
;({ savedDrafts, answersTheLastSave, theLastDraftSaves })`
  const { code } = await transformWithEsbuild(source, 'draft-doors.ts', { loader: 'ts' })
  const doors = runInNewContext(code, {
    draftReaders: new Map<number, string>(),
    draftWriter: writer,
    quitWithoutSaving: false,
    drafts,
    draftLookups: null,
    restoreSavedDrafts,
    requestLastDraftSaves,
    LAST_DRAFT_SAVE_CHANNEL,
    BrowserWindow: { getAllWindows: () => [window] },
    Error,
  }) as {
    savedDrafts: () => Promise<unknown>
    answersTheLastSave: (event: unknown) => void
    theLastDraftSaves: () => Promise<void>
  }
  return { writer, doors }
}

/**
 * One window, as Electron delivers to it: a message sent to its page reaches only the listeners
 * its page has added by then (`ipcRenderer` is an EventEmitter), and nothing is kept for later.
 */
function aWindow() {
  const page = new EventEmitter()
  const frame = {
    frameToken: 'frame-1',
    detached: false,
    isDestroyed: () => false,
    send: (channel: string) => void page.emit(channel),
  }
  const contents = Object.assign(new EventEmitter(), {
    id: 1,
    mainFrame: frame,
    isDestroyed: () => false,
  })
  const window = { isDestroyed: () => false, webContents: contents }
  const event = { sender: contents, senderFrame: frame }
  return { page, window, event, token: frame.frameToken }
}

const words = { drafts: [{ slot: LAUNCHER_SLOT, text: 'words typed', attached: [] }] }

/**
 * The screen mounts: it answers the quit's request with its book (`kept-drafts.ts`), then tells main
 * it is listening (the preload's `onLastDraftSave`).
 */
function theScreenMounts(
  page: EventEmitter,
  writer: ReturnType<typeof createDraftWriter>,
  token: string,
  doors: { answersTheLastSave: (event: unknown) => void },
  event: unknown,
) {
  page.on(LAST_DRAFT_SAVE_CHANNEL, () => void writer.write({ ...words, last: true }, token))
  doors.answersTheLastSave(event)
}

const settles = (quit: Promise<void>) =>
  Promise.race([
    quit.then(() => 'finished' as const),
    new Promise<'still waiting'>((done) => setTimeout(() => done('still waiting'), 2_000)),
  ])

it('control: a window whose screen is up answers the quit, and the quit goes on', async () => {
  const { page, window, event, token } = aWindow()
  const { writer, doors } = await mainsDraftDoors(window)
  await doors.savedDrafts()
  theScreenMounts(page, writer, token, doors, event)

  expect(await settles(doors.theLastDraftSaves())).toBe('finished')
})

it('a quit that comes while a window is still drawing its screen does not wait forever', async () => {
  const { page, window, event, token } = aWindow()
  const { writer, doors } = await mainsDraftDoors(window)
  // `main.ts` reads the saved drafts before it mounts the screen that will answer for them.
  await doors.savedDrafts()

  // The person quits in that moment: the quit asks the window for its last book.
  const quit = doors.theLastDraftSaves()
  // A moment later the screen is up and listening, as it is on every launch.
  theScreenMounts(page, writer, token, doors, event)

  expect(await settles(quit)).toBe('finished')
})
