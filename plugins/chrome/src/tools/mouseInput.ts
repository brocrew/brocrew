import type { Page } from 'playwright-core'
import { untilAbort } from '../browser/waitForBrowser.js'
import { ToolError } from './schema.js'

/**
 * Sends raw mouse or key input. Playwright waits for the page to take it without any limit, and a
 * page or a frame that is stuck never does. The call ends in time all the same, so the tab is free
 * for the next one, such as the navigate that leads out. `send` asks `check` before each further
 * input: none is sent once the call has ended.
 */
export async function sendInput(
  send: (check: () => void) => Promise<unknown>,
  timeoutMs: number,
  caller?: AbortSignal,
): Promise<void> {
  const expired = AbortSignal.timeout(timeoutMs)
  const over = caller ? AbortSignal.any([caller, expired]) : expired
  const check = () => over.throwIfAborted()
  check()
  try {
    await untilAbort(send(check), over)
  } catch (error) {
    if (!over.aborted) throw error
    throw new ToolError(
      `${
        caller?.aborted
          ? 'cancelled while the page was taking the input'
          : `the page did not take the input within ${Math.ceil(timeoutMs / 1000)} s`
      }; completion unknown, it may still arrive. If the page stays like this, go to another address with navigate, or open another tab`,
    )
  }
}

export async function runMouseAction(
  { mouse }: Page,
  action: string,
  x: number,
  y: number,
  x2: number | undefined,
  y2: number | undefined,
  button: 'left' | 'right' | 'middle',
  check: () => void,
): Promise<void> {
  if (action === 'move') await mouse.move(x, y)
  else if (action === 'click') await mouse.click(x, y, { button })
  else if (action === 'double_click') await mouse.dblclick(x, y, { button })
  else if (action === 'drag') {
    await mouse.move(x, y)
    check()
    try {
      // A down may have reached Chrome even when its RPC rejects.
      await mouse.down({ button })
      check()
      await mouse.move(x2 as number, y2 as number, { steps: 10 })
    } finally {
      await mouse.up({ button })
    }
  } else {
    await mouse.move(x, y)
    check()
    await mouse.wheel(x2 ?? 0, y2 ?? 0)
  }
}
