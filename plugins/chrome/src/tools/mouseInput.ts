import type { Page } from 'playwright-core'

export async function runMouseAction(
  page: Page,
  action: string,
  x: number,
  y: number,
  x2: number | undefined,
  y2: number | undefined,
  button: 'left' | 'right' | 'middle',
  timeoutMs: number,
  caller?: AbortSignal,
): Promise<void> {
  const expired = AbortSignal.timeout(timeoutMs)
  const check = () => {
    caller?.throwIfAborted()
    if (expired.aborted) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' })
  }
  check()
  if (action === 'move') await page.mouse.move(x, y)
  else if (action === 'click') await page.mouse.click(x, y, { button })
  else if (action === 'double_click') await page.mouse.dblclick(x, y, { button })
  else if (action === 'drag') {
    await page.mouse.move(x, y)
    check()
    try {
      // A down may have reached Chrome even when its RPC rejects.
      await page.mouse.down({ button })
      check()
      await page.mouse.move(x2 as number, y2 as number, { steps: 10 })
    } finally {
      await page.mouse.up({ button })
    }
  } else {
    await page.mouse.move(x, y)
    check()
    await page.mouse.wheel(x2 ?? 0, y2 ?? 0)
  }
  check()
}
