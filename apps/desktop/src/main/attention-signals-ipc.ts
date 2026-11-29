import { ipcMain } from './app-ipc'
import {
  ATTENTION_PREFERENCE_READ_CHANNEL,
  ATTENTION_PREFERENCE_WRITE_CHANNEL,
  WAITING_COUNT_CHANNEL,
  WAITING_COUNT_READ_CHANNEL,
} from '../shared/attention-signals'
import { AttentionSignals, type AttentionSignalEffects } from './attention-signals'
import { attentionOverlay } from './attention-overlay'
import { app, BrowserWindow, nativeImage } from 'electron'
import {
  readAttentionPreference,
  updateSettingsOf,
  writeAttentionPreference,
} from './update-settings'

/** Where the person's choice lives, and the count of what waits on them, which main alone keeps. */
export interface AttentionDriver {
  /** How much waits on the person changed: the badge, the bounce and every window follow. */
  counted(count: number, unread: number): void
  /** The number last counted, or `null` before the first count. */
  current(): number | null
}

/**
 * 731 · **One owner for how much waits on the person.** The host counts it
 * ({@link RuntimeHost.waitingOnAPerson}) and tells this; the Dock badge, the bounce and the Windows
 * overlay follow it with or without a window, and each window is sent the same number. ⚑ A new item
 * is the number going up: the first count of a run is the baseline, and bounces nothing.
 */
let driver: AttentionDriver | null = null

/** How much waits on the person changed: told by the host, before or after the signs started. */
export function attentionCounted(count: number, unread: number): void {
  driver?.counted(count, unread)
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
          count === 0 ? '' : `${count} item${count === 1 ? '' : 's'} waiting on you`,
        )
      }
    },
  }
  const attention = new AttentionSignals(effects)
  // Read once and kept: the choice changes only through the write below.
  let on = preference.read()
  let count: number | null = null
  app.on('browser-window-created', (_event, window) => {
    window.on('focus', () => attention.focused())
    // A window opened later gets the Windows overlay the earlier ones have.
    window.once('ready-to-show', () => {
      if (count !== null && process.platform === 'win32') effects.overlay(on ? count : 0)
    })
  })
  ipcMain.handle(WAITING_COUNT_READ_CHANNEL, () => count)
  ipcMain.handle(ATTENTION_PREFERENCE_READ_CHANNEL, () => on)
  ipcMain.handle(ATTENTION_PREFERENCE_WRITE_CHANNEL, (_event, signals: unknown) => {
    if (typeof signals !== 'boolean') throw new Error('Invalid attention preference.')
    preference.write(signals)
    on = signals
    attention.preferenceChanged(signals)
    return signals
  })
  return {
    counted(next, unread) {
      count = next
      attention.counted(next, on, unread)
      for (const window of windows()) window.webContents.send(WAITING_COUNT_CHANNEL, next)
    },
    current: () => count,
  }
}
