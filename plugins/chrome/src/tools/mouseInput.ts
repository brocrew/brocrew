import type { Page } from 'playwright-core'
import { untilAbort } from '../browser/waitForBrowser.js'
import { ToolError } from './schema.js'

interface Input {
  /** Throws once the call is over: nothing further may be sent. */
  check(): void
  /** Presses a key or a button that stays down until `up`; let go of at the call's end at the latest. */
  hold(down: () => Promise<unknown>, up: () => Promise<unknown>): Promise<void>
}

/**
 * Sends raw mouse or key input. Playwright waits for the page to take it without any limit, and a
 * page or a frame that is stuck never does. The call ends in time all the same, so the tab is free
 * for the next one, such as the navigate that leads out. What is still held then is let go of at
 * once, without waiting: Playwright would otherwise add it to every later click and key.
 */
export async function sendInput(
  send: (input: Input) => Promise<unknown>,
  timeoutMs: number,
  caller?: AbortSignal,
): Promise<void> {
  const expired = AbortSignal.timeout(timeoutMs)
  const over = caller ? AbortSignal.any([caller, expired]) : expired
  const held: (() => Promise<unknown>)[] = []
  const input: Input = {
    check: () => over.throwIfAborted(),
    async hold(down, up) {
      over.throwIfAborted()
      held.push(up)
      await down()
    },
  }
  input.check()
  const sent = (async () => {
    let failed: { error: unknown } | undefined
    const note = (error: unknown) => (failed ??= { error })
    await send(input).catch(note)
    while (held.length > 0) await held.pop()!().catch(note)
    if (failed) throw failed.error
  })()
  try {
    await untilAbort(sent, over)
  } catch (error) {
    if (!over.aborted) throw error
    for (const up of held.splice(0).reverse()) void up().catch(() => undefined)
    throw new ToolError(
      `${
        caller?.aborted
          ? 'cancelled while the page was taking the input'
          : `the page did not take the input within ${Math.ceil(timeoutMs / 1000)} s`
      }; completion unknown, it may still arrive. If the page stays like this, go to another address with navigate, or open another tab`,
    )
  }
}

/** The keys of a chord such as "Control+A", split as Playwright does: "Control++" ends in a plus. */
function keysOf(chord: string): string[] {
  const keys = ['']
  for (const sign of chord)
    if (sign === '+' && keys.at(-1) !== '') keys.push('')
    else keys[keys.length - 1] += sign
  return keys
}

/** Presses a chord key by key, so that none of it stays held where the page doesn't take it. */
export async function pressKeys({ keyboard }: Page, chord: string, input: Input): Promise<void> {
  for (const key of keysOf(chord))
    await input.hold(
      () => keyboard.down(key),
      () => keyboard.up(key),
    )
}

/** After Playwright's own press on an element failed: it leaves the chord's first keys held. */
export function letGoOfKeys({ keyboard }: Page, chord: string): void {
  for (const key of keysOf(chord).slice(0, -1).reverse())
    void keyboard.up(key).catch(() => undefined)
}

const DRAG_STEPS = 10

export async function runMouseAction(
  { mouse }: Page,
  action: string,
  x: number,
  y: number,
  x2: number | undefined,
  y2: number | undefined,
  button: 'left' | 'right' | 'middle',
  input: Input,
): Promise<void> {
  if (action === 'move') await mouse.move(x, y)
  else if (action === 'click') await mouse.click(x, y, { button })
  else if (action === 'double_click') await mouse.dblclick(x, y, { button })
  else if (action === 'drag') {
    const [endX, endY] = [x2 as number, y2 as number]
    await mouse.move(x, y)
    await input.hold(
      () => mouse.down({ button }),
      () => mouse.up({ button }),
    )
    // Step by step: a page that comes back late must not see the rest of a drag that is over.
    for (let step = 1; step <= DRAG_STEPS; step += 1) {
      input.check()
      const part = step / DRAG_STEPS
      await mouse.move(x + (endX - x) * part, y + (endY - y) * part)
    }
  } else {
    await mouse.move(x, y)
    input.check()
    await mouse.wheel(x2 ?? 0, y2 ?? 0)
  }
}
