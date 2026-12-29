/** The person's blocked sites, as an agent's call meets them. */
import { blockedLine, GAP_LINES } from '../blockedSites.js'
import type { ProfileBrowser } from '../browser/profileBrowser.js'
import type { ProfileStore } from '../profiles/store.js'
import type { TabState } from '../tabs.js'
import { ToolError } from './schema.js'

/** An address the person blocked is never asked for. */
export function refuseBlocked(deps: { store: ProfileStore }, address: string): void {
  const line = blockedLine(deps.store.blockedSites(), address)
  if (line) throw new ToolError(line)
}
/** Where Chrome can't hold the person's blocked sites, agents don't work. */
export async function blockingWorks(
  { browser, signal }: { browser: ProfileBrowser; signal?: AbortSignal },
  profile: string,
): Promise<void> {
  const gap = await browser.blockSites?.(profile, signal)
  if (gap) throw new ToolError(GAP_LINES[gap])
}
/** What to say when the page was stopped on its way, as after a redirect or a click; said once. */
export async function stoppedLine(
  deps: { store: ProfileStore },
  tab: TabState,
  error?: unknown,
): Promise<string | undefined> {
  // Chrome refuses the navigation a moment before it names the address it refused.
  if (!tab.refusedUrl && error && String(error).includes('net::ERR_BLOCKED_BY_CLIENT'))
    await tab.page.waitForEvent('requestfailed', { timeout: 1000 }).catch(() => undefined)
  const address = tab.refusedUrl
  tab.refusedUrl = undefined
  return address && blockedLine(deps.store.blockedSites(), address)
}
