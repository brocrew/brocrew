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

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'shows a failed initial pairing instead of claiming the list is still loading',
  async () => {
    const access = await servePhoneOver(oneConversationHost(handover([]), 'fictional-pairing'))
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.route('**/api/pair', (route) => route.fulfill({ status: 503, body: '' }))
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        const error = phone.locator('[data-cy="conversations-error"]')
        await error.waitFor()
        expect(await error.textContent()).toContain(
          'Could not read the conversations: Could not pair with the Mac.',
        )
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
