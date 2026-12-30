import type { ProfileBrowser } from './browser/profileBrowser.js'
import type { Logger } from './logger.js'
import { watchWindow } from './tools/showTab.js'
const OPEN_START_URL = 'https://www.google.com/'
export interface ProfileOpener {
  open(profile: string, signal?: AbortSignal): Promise<void>
}
export function createProfileOpener(opts: {
  browser: ProfileBrowser
  logger: Logger
  startUrl?: string
  profileExists?: (profile: string) => boolean
}): ProfileOpener {
  const { browser, logger } = opts
  const startUrl = opts.startUrl ?? OPEN_START_URL
  return {
    async open(profile, signal) {
      try {
        await browser.exclusive(profile, async () => {
          if (opts.profileExists?.(profile) === false) throw new Error('profile does not exist')
          await browser.ensure(profile, signal)
          // Before the first window, which can bring tabs of the last time back, and once a page is
          // there. The person's window opens even where Chrome can't hold their blocked sites.
          await browser.blockSites?.(profile, signal)
          const fresh = await browser.newPage(profile, { newWindow: false, signal })
          await browser.blockSites?.(profile, signal)
          await fresh.bringToFront()
          // The window is already up, so Open answers once the page starts arriving, not when it has
          // loaded. A page that did not arrive still shows a window; a closed page or Chrome does not.
          await fresh
            .goto(startUrl, { waitUntil: 'commit', timeout: 15000 })
            .catch((error: unknown) => {
              if (fresh.isClosed()) throw error
            })
        })
      } finally {
        watchWindow({ browser, logger }, profile)
      }
    },
  }
}
