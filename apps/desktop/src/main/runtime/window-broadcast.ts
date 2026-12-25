import type { MainThreadWork } from '../stall-watch'

interface WindowTarget {
  isDestroyed(): boolean
  readonly webContents: {
    isDestroyed(): boolean
    send(channel: string, message: unknown): void
  }
}

/** One window that cannot be told does not stop the others. */
export function tellEveryWindow(
  windows: readonly WindowTarget[],
  channel: string,
  message: unknown,
  failed: (error: unknown) => void,
): void {
  for (const window of windows) {
    try {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send(channel, message)
      }
    } catch (error) {
      failed(error)
    }
  }
}

export function broadcastRuntime(
  windows: () => readonly WindowTarget[],
  channel: string,
  message: unknown,
  failed: (error: unknown) => void,
  timing: Pick<MainThreadWork, 'timed'>,
  phase: 'window state broadcast' | 'window change broadcast' | 'window provider broadcast',
): void {
  timing.timed(phase, () => {
    tellEveryWindow(windows(), channel, message, failed)
  })
}
