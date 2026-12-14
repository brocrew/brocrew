import { BrowserWindow } from 'electron'
import { LAST_DRAFT_SAVE_CHANNEL } from '../shared/saved-drafts'
import { ipcMain } from './app-ipc'
import { createDraftWriter, requestLastDraftSaves, type DraftWriter } from './drafts-file'
import { restoreSavedDrafts, type RestoreSavedDraftsDeps } from './saved-drafts'

type DraftLookups = Pick<RestoreSavedDraftsDeps, 'exists' | 'openRequests'>

export function createAppDrafts() {
  let draftLookups: DraftLookups | null = null

  let draftWriter: DraftWriter | null = null

  const draftReaders = new Map<number, string>()

  async function theLastDraftSaves(): Promise<void> {
    const writer = draftWriter
    if (writer === null) return
    const readers = BrowserWindow.getAllWindows().flatMap((window) => {
      if (window.isDestroyed()) return []
      const contents = window.webContents
      const token = draftReaders.get(contents.id)
      return token === undefined ? [] : [{ contents, token }]
    })
    const outcome = await requestLastDraftSaves(writer, readers, LAST_DRAFT_SAVE_CHANNEL)
    if (outcome === 'failed') throw new Error('the last unsent drafts could not be written to disk')
  }

  function register(drafts: Parameters<typeof createDraftWriter>[0]): void {
    const writer = createDraftWriter(drafts)
    draftWriter = writer
    // The quit asks a window for its last book only once it listens; it waits for every one it asked.
    ipcMain.on('app:answers-last-draft-save', (event) => {
      const reader = event.sender
      const frame = event.senderFrame
      if (frame && !frame.isDestroyed() && !frame.detached && frame === reader.mainFrame) {
        if (!draftReaders.has(reader.id)) {
          const forget = (): void => {
            draftReaders.delete(reader.id)
            reader.removeListener('render-process-gone', forget)
            reader.removeListener('destroyed', forget)
            reader.removeListener('did-navigate', forget)
          }
          reader.once('render-process-gone', forget)
          reader.once('destroyed', forget)
          reader.once('did-navigate', forget)
        }
        draftReaders.set(reader.id, frame.frameToken)
      }
    })
    ipcMain.handle('app:saved-drafts', () => {
      return restoreSavedDrafts(drafts.read(), {
        exists: (sessionId) => draftLookups?.exists(sessionId) ?? true,
        openRequests: (requests) => draftLookups?.openRequests?.(requests) ?? null,
        drop: (slots) => void writer.retire(slots),
      })
    })
    ipcMain.handle('app:save-drafts', (event, saved: unknown) => {
      const frame = event.senderFrame
      return writer.write(saved, frame && !frame.isDestroyed() ? frame.frameToken : undefined)
    })
  }

  function keepDraftLookups(lookups: DraftLookups): void {
    draftLookups = lookups
  }

  return { register, keepDraftLookups, theLastDraftSaves }
}
