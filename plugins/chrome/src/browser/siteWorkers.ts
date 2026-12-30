import type { Page } from 'playwright-core'
import { settledWithin } from '../settled.js'
import { untilAbort } from './waitForBrowser.js'

/**
 * A site visited before can answer from a service worker it keeps in Chrome. No request is made
 * then, so no rule of Chrome's stops it. Taking the worker away leaves the person signed in.
 * Chrome does so for the site's own pages, not for a worker set up inside another site's page.
 */
export async function removeSiteWorkers(
  page: Page,
  listed: (address: string) => boolean,
  signal: AbortSignal,
): Promise<void> {
  const session = await untilAbort(page.context().newCDPSession(page), signal, (late) => {
    void late.detach().catch(() => undefined)
  })
  try {
    // Chrome names all it keeps at once; the BroCrew helper's own is always among them.
    const kept = new Promise<string[]>((tell) =>
      session.once('ServiceWorker.workerRegistrationUpdated', ({ registrations }) =>
        tell(registrations.map((one) => one.scopeURL)),
      ),
    )
    await untilAbort(session.send('ServiceWorker.enable'), signal)
    for (const scopeURL of new Set((await untilAbort(kept, signal)).filter(listed)))
      await untilAbort(session.send('ServiceWorker.unregister', { scopeURL }), signal)
  } finally {
    await settledWithin(session.detach(), 100)
  }
}
