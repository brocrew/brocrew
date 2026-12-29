import type { ProfileBrowser } from './browser/profileBrowser.js'
import { blockingWorks } from './tools/blocking.js'

export interface WindowTasks {
  open(profile: string, url: string, allowed?: () => void, signal?: AbortSignal): Promise<void>
}

// Opening a window never reserves a session or waits for the person.
export function createWindowTasks({ browser }: { browser: ProfileBrowser }): WindowTasks {
  return {
    async open(profile, url, allowed, signal) {
      await browser.exclusive(profile, async () => {
        allowed?.()
        await browser.ensure(profile, signal)
        await blockingWorks({ browser, signal }, profile)
        allowed?.()
        const page = await browser.newPage(profile, { newWindow: false, signal })
        await blockingWorks({ browser, signal }, profile)
        allowed?.()
        await page
          .goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 })
          .catch(() => undefined)
        await page.bringToFront()
      })
    },
  }
}
