import type { ScheduledOccurrence } from '../shared/scheduled-work-contract'
import {
  CLAIM_DESKTOP_REMINDER,
  OPEN_DESKTOP_ATTENTION,
  type DesktopAttentionTarget,
} from '../shared/desktop-attention'
import type { IpcRenderer } from 'electron'
import {
  ATTENTION_PREFERENCE_READ_CHANNEL,
  ATTENTION_PREFERENCE_WRITE_CHANNEL,
  WAITING_COUNT_CHANNEL,
  WAITING_COUNT_READ_CHANNEL,
  type WaitingByConversation,
  type WaitingCountBridge,
  type WaitingCountReading,
} from '../shared/attention-signals'

/** 731 · the count of what waits on the person, and the person's choice to be shown it: main's. */
export function attentionBridge(ipcRenderer: IpcRenderer) {
  return Object.freeze({
    claimDesktopReminderToast: (occurrence: ScheduledOccurrence): Promise<boolean> =>
      ipcRenderer.invoke(CLAIM_DESKTOP_REMINDER, occurrence) as Promise<boolean>,
    onDesktopAttention: (
      listener: (targets: readonly DesktopAttentionTarget[]) => void,
    ): (() => void) => {
      let subscribed = true
      const receive = (): void => {
        void ipcRenderer.invoke(OPEN_DESKTOP_ATTENTION).then(
          (targets: readonly DesktopAttentionTarget[] | null) => {
            if (subscribed && targets !== null) listener(targets)
          },
          () => undefined,
        )
      }
      ipcRenderer.on(OPEN_DESKTOP_ATTENTION, receive)
      receive()
      return () => {
        subscribed = false
        ipcRenderer.off(OPEN_DESKTOP_ATTENTION, receive)
      }
    },
    /** How much waits on the person, counted in main: read once, then told on every change. */
    waitingCount: Object.freeze({
      read: (): Promise<WaitingCountReading | null> =>
        ipcRenderer.invoke(WAITING_COUNT_READ_CHANNEL) as Promise<WaitingCountReading | null>,
      onWaitingCount: (listener: Parameters<WaitingCountBridge['onWaitingCount']>[0]) => {
        const forward = (
          _event: unknown,
          count: number,
          byConversation: WaitingByConversation,
        ): void => {
          if (typeof count === 'number') listener(count, byConversation)
        }
        ipcRenderer.on(WAITING_COUNT_CHANNEL, forward)
        return () => {
          ipcRenderer.off(WAITING_COUNT_CHANNEL, forward)
        }
      },
    } satisfies WaitingCountBridge),
    /** Whether the Dock, taskbar and badge say when something needs the person; main keeps it. */
    attentionPreference: Object.freeze({
      read: (): Promise<boolean> =>
        ipcRenderer.invoke(ATTENTION_PREFERENCE_READ_CHANNEL) as Promise<boolean>,
      write: (signals: boolean): Promise<boolean> =>
        ipcRenderer.invoke(ATTENTION_PREFERENCE_WRITE_CHANNEL, signals) as Promise<boolean>,
    }),
  })
}
