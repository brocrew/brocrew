import type { WebContents } from 'electron'

/** Works for a window, and calls `gone` when that window closes, reloads or crashes meanwhile. */
export async function whileTheWindowLasts<T>(
  window: WebContents,
  gone: () => void,
  work: () => Promise<T>,
): Promise<T> {
  window.on('did-navigate', gone)
  window.on('render-process-gone', gone)
  window.on('destroyed', gone)
  try {
    return await work()
  } finally {
    window.removeListener('did-navigate', gone)
    window.removeListener('render-process-gone', gone)
    window.removeListener('destroyed', gone)
  }
}
