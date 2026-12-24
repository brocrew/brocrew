import { afterEach, describe, expect, it } from 'vitest'
import { chromium, type Browser } from 'playwright-core'
import { clickElement } from '../src/tools/clickInput.js'
import { waitForCondition, type ToolDeps } from '../src/tools/common.js'

const enabled = process.env.BROCREW_CHROME_NATIVE_ABORT_TEST === '1'
describe.skipIf(!enabled)('native Playwright action cancellation in an isolated browser', () => {
  let browser: Browser | undefined
  afterEach(async () => {
    await browser?.close()
  })

  it('ends an auto-waiting click before its target appears and keeps the tab usable', async () => {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
    const page = await browser.newPage()
    await page.setContent('<div id="host"></div>')
    const stop = new AbortController()
    const pending = clickElement(
      { signal: stop.signal } as ToolDeps,
      page.locator('#target'),
      { button: 'left', clickCount: 1 },
      10_000,
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    stop.abort()
    const ended = await Promise.race([
      pending.then(
        () => true,
        () => true,
      ),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 1000)),
    ])
    expect(ended).toBe(true)
    await expect(pending).rejects.toThrow('nothing was sent')
    await page.evaluate(() => {
      const state = window as Window & { clicks?: number }
      state.clicks = 0
      const button = document.createElement('button')
      button.id = 'target'
      button.onclick = () => {
        state.clicks = (state.clicks ?? 0) + 1
      }
      document.querySelector('#host')!.append(button)
    })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(await page.evaluate(() => (window as Window & { clicks?: number }).clicks)).toBe(0)
    expect(await page.locator('#target').count()).toBe(1)
  })

  it('ends a native condition wait on caller abort and keeps the page usable', async () => {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
    const page = await browser.newPage()
    await page.setContent('<title>Still here</title><div>fictional</div>')
    const stop = new AbortController()
    const waiting = waitForCondition(
      (timeout, signal) => page.getByText('never appears').waitFor({ timeout, signal }),
      stop.signal,
      Date.now() + 10_000,
      'the text did not appear',
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    stop.abort()
    let timer: ReturnType<typeof setTimeout> | undefined
    const result = await Promise.race([
      waiting.then(
        () => ({ settled: true, error: undefined }),
        (error: unknown) => ({ settled: true, error }),
      ),
      new Promise<{ settled: false }>((resolve) => {
        timer = setTimeout(() => resolve({ settled: false }), 500)
      }),
    ])
    if (timer) clearTimeout(timer)
    expect(result).toMatchObject({ settled: true, error: { name: 'AbortError' } })
    expect(await page.title()).toBe('Still here')
  })
})
