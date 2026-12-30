import { ipcMain } from './app-ipc'
import {
  ATTENTION_PREFERENCE_READ_CHANNEL,
  ATTENTION_PREFERENCE_WRITE_CHANNEL,
  WAITING_COUNT_CHANNEL,
  WAITING_COUNT_READ_CHANNEL,
  type WaitingByConversation,
  type WaitingCountReading,
} from '../shared/attention-signals'
import { AttentionSignals, type AttentionSignalEffects } from './attention-signals'
import { attentionOverlay } from './attention-overlay'
import { counted } from '../shared/count-words'
import { app, BrowserWindow, nativeImage } from 'electron'
import {
  readAttentionPreference,
  updateSettingsOf,
  writeAttentionPreference,
} from './update-settings'

export interface AttentionDriver {
  /** How much waits on the person changed: the badge, the bounce and every window follow. */
  counted(count: number, unread: number, byConversation: WaitingByConversation, asked: number): void
  /** The number last counted, or `null` before the first count. */
  current(): number | null
}

let driver: AttentionDriver | null = null

export function attentionCounted(
  count: number,
  unread: number,
  byConversation: WaitingByConversation,
  asked: number,
): void {
  driver?.counted(count, unread, byConversation, asked)
}

/**
 * Starts the signs, keeping the person's choice in this computer's settings file (a hidden launch
 * keeps its own). ⚑ The first count waits for the first window to load: on a large workspace the
 * first read of the queue takes seconds, and it must not hold the window back.
 */
export function startAttentionSignals(
  hidden: boolean,
  firstWindowLoad: Promise<void>,
  host: { tellTheWaitingCount(): unknown },
): AttentionDriver {
  const file = updateSettingsOf({
    appData: app.getPath('appData'),
    userData: app.getPath('userData'),
    hidden,
  }).file
  driver = driveAttentionSignals({
    read: () => readAttentionPreference(file),
    write: (signals) => writeAttentionPreference(file, signals),
  })
  void firstWindowLoad.then(() => setImmediate(() => host.tellTheWaitingCount()))
  return driver
}

function driveAttentionSignals(preference: {
  read(): boolean
  write(signals: boolean): void
}): AttentionDriver {
  const windows = (): BrowserWindow[] =>
    BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
  const effects: AttentionSignalEffects = {
    platform: process.platform,
    isFocused: () => windows().some((window) => window.isFocused()),
    badge: (count) => {
      if (process.platform === 'darwin') app.dock?.setBadge(count === 0 ? '' : String(count))
      else if (process.platform === 'linux') app.setBadgeCount(count)
    },
    bounce: (kind) => app.dock?.bounce(kind),
    cancelBounce: (id) => app.dock?.cancelBounce(id),
    flash: (active) => {
      for (const window of windows()) window.flashFrame(active)
    },
    overlay: (count) => {
      const png = attentionOverlay(count)
      for (const window of windows()) {
        window.setOverlayIcon(
          png === null ? null : nativeImage.createFromBuffer(png),
          count === 0 ? '' : `${counted(count, 'item')} waiting on you`,
        )
      }
    },
  }
  const attention = new AttentionSignals(effects)
  // Read once and kept: the choice changes only through the write below.
  let on = preference.read()
  let waiting: WaitingCountReading | null = null
  app.on('browser-window-created', (_event, window) => {
    window.on('focus', () => attention.focused())
    // A window opened later gets the Windows overlay the earlier ones have.
    window.once('ready-to-show', () => {
      if (waiting !== null && process.platform === 'win32') effects.overlay(on ? waiting.count : 0)
    })
  })
  ipcMain.handle(WAITING_COUNT_READ_CHANNEL, () => waiting)
  ipcMain.handle(ATTENTION_PREFERENCE_READ_CHANNEL, () => on)
  ipcMain.handle(ATTENTION_PREFERENCE_WRITE_CHANNEL, (_event, signals: unknown) => {
    if (typeof signals !== 'boolean') throw new Error('Invalid attention preference.')
    preference.write(signals)
    on = signals
    attention.preferenceChanged(signals)
    return signals
  })
  return {
    counted(count, unread, byConversation, asked) {
      waiting = { count, byConversation }
      attention.counted(count, on, unread, asked)
      for (const window of windows())
        window.webContents.send(WAITING_COUNT_CHANNEL, count, byConversation)
    },
    current: () => waiting?.count ?? null,
  }
}
