import { appClosing } from './app-closing'
import type { RuntimeChangeMessage, RuntimeChangeSubject } from '../../../shared/runtime-ipc'

/**
 * Renderer side of RUNTIME_CHANGED_CHANNEL: lists re-read when main announces a change, even one
 * no gesture here caused. A subject with no reader is dropped; nothing is asked once the app is
 * closing. No coalescing here: readers that need it use `oneReadAtATime`.
 */
export function whenTheWorldMoves(
  subscribe: (listener: (message: RuntimeChangeMessage) => void) => () => void,
  readers: Readonly<Record<RuntimeChangeSubject, (message: RuntimeChangeMessage) => void>>,
  /**
   * Injectable because beginClosing cannot be undone; the real flag would leak into later tests.
   */
  isClosing: () => boolean = () => appClosing.value,
): () => void {
  return subscribe((message) => {
    if (isClosing()) return
    // `hasOwn`, so a subject without its own reader, or an Object.prototype name, is dropped.
    if (!Object.hasOwn(readers, message.what)) return
    readers[message.what](message)
  })
}
