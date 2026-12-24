import { AsyncLocalStorage } from 'node:async_hooks'
import type { Page } from 'playwright-core'

const pressing = new AsyncLocalStorage<true>()

/** Runs an action the agent takes on a page. Only what it sends counts as a press by the person. */
export const asPress = <T>(act: () => Promise<T>): Promise<T> => pressing.run(true, act)

type Send = (method: string, params?: Record<string, unknown>) => Promise<unknown>
type InProcess = {
  _connection?: {
    toImpl(page: unknown): { browserContext: { _browser: { _session: { send: Send } } } }
  }
}
let told = false

/**
 * Playwright 1.62 marks each of its calls into a page as a press by the person, also when it only
 * reads the title or a snapshot. Chrome then lets the page do what needs a press, such as opening
 * a file dialog in front of the person. Playwright has no option for it, so take the mark off
 * where its commands leave for Chrome, except during an action.
 */
export function readsAreNoPress(page: Page): void {
  if (told) return
  let session
  try {
    session = (page as unknown as InProcess)._connection?.toImpl(page).browserContext._browser
      ._session
  } catch {
    // Playwright no longer knows a page that closed as it opened. The next page does it.
  }
  if (!session) return
  told = true
  const commands = Object.getPrototypeOf(session) as { send: Send }
  const send = commands.send
  commands.send = function (this: unknown, method, params) {
    const reading = params?.userGesture === true && !pressing.getStore()
    return send.call(this, method, reading ? { ...params, userGesture: false } : params)
  }
}
