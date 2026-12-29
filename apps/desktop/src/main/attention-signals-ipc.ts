import { z } from 'zod'
import type { createAppWindows } from './app-window'
import { bringBackTheWindow } from './window-comes-back'
import { DesktopAttention } from './desktop-attention'
import { findDesktopAttentionDestinations } from './desktop-attention-destination'
import {
  CLAIM_DESKTOP_REMINDER,
  OPEN_DESKTOP_ATTENTION,
  desktopAttentionKey,
  type DesktopAttentionTarget,
} from '../shared/desktop-attention'
import type { RuntimeHost } from './runtime/runtime-host'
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
import { app, BrowserWindow, nativeImage, Notification } from 'electron'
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
  requestsRead(requests: readonly DesktopAttentionTarget[]): void
  remindersChanged(): void
  claimsRemindersInMain(): boolean
}

let driver: AttentionDriver | null = null
const destinations = new WeakMap<Electron.WebContents, readonly DesktopAttentionTarget[]>()

export function attentionCounted(
  count: number,
  unread: number,
  byConversation: WaitingByConversation,
  asked: number,
): void {
  driver?.counted(count, unread, byConversation, asked)
}

export function desktopRequestsRead(requests: readonly DesktopAttentionTarget[]): void {
  driver?.requestsRead(requests)
}

export function desktopRemindersChanged(): void {
  driver?.remindersChanged()
}

type AttentionHost = Pick<
  RuntimeHost,
  | 'tellTheWaitingCount'
  | 'readScheduledWork'
  | 'claimScheduledReminderToast'
  | 'readConversationIdentity'
  | 'whatToCallTheConversation'
  | 'questionsForAPerson'
  | 'personsQueue'
>

/**
 * Starts the signs, keeping the person's choice in this computer's settings file (a hidden launch
 * keeps its own). ⚑ The first count waits for the first window to load: on a large workspace the
 * first read of the queue takes seconds, and it must not hold the window back.
 */
export function startAttentionSignals(
  hidden: boolean,
  windows: ReturnType<typeof createAppWindows>,
  host: AttentionHost,
): AttentionDriver {
  const file = updateSettingsOf({
    appData: app.getPath('appData'),
    userData: app.getPath('userData'),
    hidden,
  }).file
  driver = driveAttentionSignals(
    {
      read: () => readAttentionPreference(file),
      write: (signals) => writeAttentionPreference(file, signals),
    },
    hidden
      ? null
      : {
          host,
          open: (targets) =>
            openDesktopAttention(
              targets,
              (window) => windows.isSetupWindow(window.webContents),
              windows.createWindow,
            ),
        },
  )
  ipcMain.handle(CLAIM_DESKTOP_REMINDER, (_event, input: unknown) => {
    const occurrence = z.object({ id: z.string().min(1), dueAt: z.number().finite() }).parse(input)
    if (driver?.claimsRemindersInMain()) return false
    return host.claimScheduledReminderToast(occurrence)
  })
  void windows.firstWindowLoad.then(() => setImmediate(() => host.tellTheWaitingCount()))
  return driver
}

function driveAttentionSignals(
  preference: {
    read(): boolean
    write(signals: boolean): void
  },
  desktop: {
    host: AttentionHost
    open: (targets: readonly DesktopAttentionTarget[]) => void
  } | null,
): AttentionDriver {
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
  const canNotify = () =>
    on &&
    (process.platform === 'darwin' || process.platform === 'win32') &&
    !effects.isFocused() &&
    Notification.isSupported()
  let claimedReminders = new Set<string>()
  const native =
    desktop === null
      ? null
      : new DesktopAttention({
          canNotify,
          describe: ({ conversation, id, kind }) => {
            const identity = desktop.host.readConversationIdentity(conversation)
            const todo =
              kind === 'question' &&
              desktop.host
                .questionsForAPerson()
                .rows.some(
                  ({ request, action }) =>
                    request.askedBy === conversation &&
                    request.requestId === id &&
                    action !== undefined,
                )
            return {
              kind: todo ? 'todo' : kind,
              title:
                identity === null
                  ? 'BroCrew'
                  : identity.author === null
                    ? identity.address
                    : `${identity.address} · ${identity.title}`,
              agent: desktop.host.whatToCallTheConversation(conversation),
            }
          },
          claim(target) {
            if (target.kind !== 'reminder') return true
            if (!desktop.host.claimScheduledReminderToast(target)) return false
            claimedReminders.add(desktopAttentionKey(target))
            return true
          },
          show(title, body, click, closed) {
            const notice = new Notification({ title, body, silent: true, timeoutType: 'never' })
            notice.on('click', click)
            notice.on('close', closed)
            notice.show()
            return () => notice.close()
          },
          open(targets) {
            void findDesktopAttentionDestinations(desktop.host, targets)
              .then((confirmed) => {
                if (confirmed.length > 0) desktop.open(confirmed)
              })
              .catch(() => console.warn('Could not open the item from a desktop notification.'))
          },
        })
  app.on('before-quit', () => native?.clear())
  app.on('browser-window-created', (_event, window) => {
    window.on('focus', () => {
      attention.focused()
      native?.focused()
    })
    // A window opened later gets the Windows overlay the earlier ones have.
    window.once('ready-to-show', () => {
      if (waiting !== null && process.platform === 'win32') effects.overlay(on ? waiting.count : 0)
    })
  })
  ipcMain.handle(OPEN_DESKTOP_ATTENTION, ({ sender }) => {
    const target = destinations.get(sender) ?? null
    destinations.delete(sender)
    return target
  })
  ipcMain.handle(WAITING_COUNT_READ_CHANNEL, () => waiting)
  ipcMain.handle(ATTENTION_PREFERENCE_READ_CHANNEL, () => on)
  ipcMain.handle(ATTENTION_PREFERENCE_WRITE_CHANNEL, (_event, signals: unknown) => {
    if (typeof signals !== 'boolean') throw new Error('Invalid attention preference.')
    preference.write(signals)
    on = signals
    attention.preferenceChanged(signals)
    if (!on) native?.clear()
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
    claimsRemindersInMain: () => native !== null && canNotify(),
    requestsRead(requests) {
      withNativeAttention(() => native?.updateRequests(requests))
    },
    remindersChanged() {
      if (native === null || desktop === null) return
      withNativeAttention(() => {
        const waiting: DesktopAttentionTarget[] = []
        const claimed = new Set<string>()
        for (const row of desktop.host.readScheduledWork()) {
          for (const { dueAt, needsToast } of row.reminderOccurrences) {
            const target = {
              kind: 'reminder' as const,
              conversation: row.from.conversation,
              id: row.id,
              dueAt,
            }
            const key = desktopAttentionKey(target)
            if (claimedReminders.has(key)) claimed.add(key)
            if (needsToast || claimed.has(key)) waiting.push(target)
          }
        }
        claimedReminders = claimed
        native.updateReminders(waiting)
      })
    },
  }
}

function withNativeAttention(run: () => void): void {
  try {
    run()
  } catch {
    console.warn('Could not update desktop notifications.')
  }
}

function openDesktopAttention(
  targets: readonly DesktopAttentionTarget[],
  owns: (window: BrowserWindow) => boolean,
  create: () => void,
): void {
  const setupWindow = () => BrowserWindow.getAllWindows().find(owns)
  const existing = setupWindow()
  bringBackTheWindow(existing, create)
  const window = existing ?? setupWindow()
  if (window === undefined) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  const contents = window.webContents
  destinations.set(contents, targets)
  contents.send(OPEN_DESKTOP_ATTENTION)
}
