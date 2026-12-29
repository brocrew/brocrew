import type { BrowserWindow, IpcMain, WebContents } from 'electron'
import {
  ASKED_OF_WINDOW_CHANNEL,
  WINDOW_DID_CHANNEL,
  type AskedOfWindow,
  type AsksWindow,
  type WindowDid,
} from '../shared/asked-of-window'

const ANSWERS_WITHIN_MS = 30_000
/**
 * These start or end programs or turns, wait for a download, a server, a model list or a message box, or go
 * through a file.
 */
const SLOW: ReadonlySet<AskedOfWindow['kind']> = new Set([
  'write',
  'start',
  'archive',
  'model',
  'stop-now',
  'emergency-stop',
  'open-workspace',
  'create-workspace',
  'check-updates',
  'download-update',
  'update-now',
  'add-server',
  'update-plugin',
  'install-plugin',
  'set-up-plugin',
  'start-phone-access',
  'export-conversation',
  'export-provider-file',
  'import-conversation',
])
const SLOW_WITHIN_MS = 5 * 60_000

const NO_WINDOW: WindowDid = {
  done: false,
  says: 'The BroCrew window is closed, so nothing was done.',
}
const NO_ANSWER: WindowDid = {
  done: false,
  says: 'The window closed or did not answer in time, so it is not known whether it was done.',
}

/** Asks the window to do something, and answers what the window itself says of it. */
export function asksTheWindow(
  appWindow: () => Pick<BrowserWindow, 'isDestroyed' | 'webContents'> | undefined,
  ipc: Pick<IpcMain, 'on'>,
  answersWithinMs = ANSWERS_WITHIN_MS,
  slowWithinMs = SLOW_WITHIN_MS,
): AsksWindow {
  const waiting = new Map<number, { window: WebContents; end: (said: WindowDid) => void }>()
  let asks = 0
  ipc.on(WINDOW_DID_CHANNEL, (event, ask: number, { done, says }: WindowDid) => {
    const one = waiting.get(ask)
    if (one?.window === event.sender) one.end({ done: done === true, says: String(says) })
  })
  return (asked) => {
    const itsWindow = appWindow()
    if (!itsWindow || itsWindow.isDestroyed()) return Promise.resolve(NO_WINDOW)
    const window = itsWindow.webContents
    const ask = ++asks
    return new Promise((answer) => {
      const gone = (): void => end(NO_ANSWER)
      const late = setTimeout(
        () => end(NO_ANSWER),
        SLOW.has(asked.kind) ? slowWithinMs : answersWithinMs,
      )
      function end(said: WindowDid): void {
        waiting.delete(ask)
        clearTimeout(late)
        window.off('destroyed', gone)
        answer(said)
      }
      waiting.set(ask, { window, end })
      window.once('destroyed', gone)
      window.send(ASKED_OF_WINDOW_CHANNEL, ask, asked)
    })
  }
}
