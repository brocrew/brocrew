import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, SESSION } from './helpers/queue-fixtures'
import { deferred } from './helpers/test-timing'

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1').each(['refused', 'rejected'] as const)(
  'publishes the conversation list independently of a %s queue read',
  async (queueFailure) => {
    const host = oneConversationHost(handover([]), 'fictional-list-reading')
    const reading = deferred<ReturnType<typeof host.listConversations>>()
    const access = await servePhoneOver({ ...host, listConversations: () => reading.promise })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.route('**/api/command', async (route) => {
          if (route.request().postDataJSON().kind !== 'personsQueue') return route.continue()
          if (queueFailure === 'rejected') return route.abort()
          return route.fulfill({ json: { value: { refused: 'Queue is unavailable.' } } })
        })
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        const loading = phone.locator('[data-cy="conversations-loading"]')
        await loading.waitFor()
        reading.resolve(host.listConversations())
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).waitFor()
        expect(await loading.count()).toBe(0)
        expect(await phone.locator('[data-cy="conversations-error"]').count()).toBe(0)
      } finally {
        await browser.close()
      }
    } finally {
      reading.resolve(host.listConversations())
      await access.stop()
    }
  },
  30_000,
)

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1').each(['refused', 'rejected'] as const)(
  'shows a %s initial pairing instead of claiming the list is still loading',
  async (pairingFailure) => {
    const access = await servePhoneOver(oneConversationHost(handover([]), 'fictional-pairing'))
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.route('**/api/pair', (route) =>
          pairingFailure === 'rejected'
            ? route.abort()
            : route.fulfill({ status: 503, body: '' }),
        )
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        const error = phone.locator('[data-cy="conversations-error"]')
        await error.waitFor()
        expect(await error.textContent()).toContain('Could not read the conversations:')
        if (pairingFailure === 'refused')
          expect(await error.textContent()).toContain('Could not pair with the Mac.')
        expect(await phone.locator('[data-cy="conversations-loading"]').count()).toBe(0)
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'keeps list reads ordered when an early queue failure allows another refresh',
  async () => {
    const host = oneConversationHost(handover([]), 'fictional-list-order')
    const first = deferred<{ refused: string }>()
    // The session store also lists for live state; hold its epoch while exercising the page list.
    const stateEpoch = deferred<ReturnType<typeof host.currentEpoch>>()
    let listReads = 0
    const access = await servePhoneOver({
      ...host,
      currentEpoch: () => stateEpoch.promise,
      listConversations: () => {
        listReads += 1
        return listReads === 1 ? first.promise : host.listConversations()
      },
    })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        let queueReads = 0
        await phone.route('**/api/command', async (route) => {
          if (route.request().postDataJSON().kind !== 'personsQueue') return route.continue()
          queueReads += 1
          return route.abort()
        })
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await expect.poll(() => listReads).toBe(1)
        await expect.poll(() => queueReads).toBeGreaterThanOrEqual(1)
        const beforeNotice = queueReads
        access.publish({ kind: 'change', message: { what: 'conversations' } })
        await expect.poll(() => queueReads).toBeGreaterThan(beforeNotice)
        // An older request is still in flight; no newer publication may race past it.
        expect(listReads).toBe(1)
        first.resolve({ refused: 'The old read failed.' })
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).waitFor()
        expect(listReads).toBeGreaterThanOrEqual(2)
        expect(await phone.locator('[data-cy="conversations-error"]').count()).toBe(0)
      } finally {
        await browser.close()
      }
    } finally {
      first.resolve({ refused: 'The old read failed.' })
      stateEpoch.resolve(host.currentEpoch())
      await access.stop()
    }
  },
  30_000,
)
