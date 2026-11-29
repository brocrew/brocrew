import type { IpcRenderer } from 'electron'
import {
  ATTENTION_PREFERENCE_READ_CHANNEL,
  ATTENTION_PREFERENCE_WRITE_CHANNEL,
  WAITING_COUNT_CHANNEL,
  WAITING_COUNT_READ_CHANNEL,
} from '../shared/attention-signals'

/** 731 · the count of what waits on the person, and the person's choice to be shown it: main's. */
export function attentionBridge(ipcRenderer: IpcRenderer) {
  return Object.freeze({
    /** How much waits on the person, counted in main: read once, then told on every change. */
    waitingCount: Object.freeze({
      read: (): Promise<number | null> =>
        ipcRenderer.invoke(WAITING_COUNT_READ_CHANNEL) as Promise<number | null>,
      onWaitingCount: (listener: (count: number) => void): (() => void) => {
        const forward = (_event: unknown, count: unknown): void => {
          if (typeof count === 'number') listener(count)
        }
        ipcRenderer.on(WAITING_COUNT_CHANNEL, forward)
        return () => {
          ipcRenderer.off(WAITING_COUNT_CHANNEL, forward)
        }
      },
    }),
    /** Whether the Dock, taskbar and badge say when something needs the person; main keeps it. */
    attentionPreference: Object.freeze({
      read: (): Promise<boolean> =>
        ipcRenderer.invoke(ATTENTION_PREFERENCE_READ_CHANNEL) as Promise<boolean>,
      write: (signals: boolean): Promise<boolean> =>
        ipcRenderer.invoke(ATTENTION_PREFERENCE_WRITE_CHANNEL, signals) as Promise<boolean>,
    }),
  })
}
