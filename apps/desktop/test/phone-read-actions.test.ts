import { chromium } from 'playwright'
import { it } from 'vitest'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, SESSION } from './helpers/queue-fixtures'

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1').each(['refused', 'rejected'] as const)(
  'opens a successfully listed conversation after a %s queue read',
  async (queueFailure) => {
    const access = await servePhoneOver(oneConversationHost(handover([]), 'fictional-read-actions'))
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.route('**/api/command', (route) => {
          if (route.request().postDataJSON().kind !== 'personsQueue') return route.continue()
          if (queueFailure === 'rejected') return route.abort()
          return route.fulfill({ json: { value: { refused: 'Queue is unavailable.' } } })
        })
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        const row = phone.locator(`[data-cy="open-session-${SESSION}"]`)
        await row.waitFor()
        await row.click()
        await phone.locator('[data-screen="conversation"] [data-cy="session-status"]').waitFor()
        await phone.getByRole('button', { name: 'Back', exact: true }).click()
        await phone.getByRole('button', { name: 'New', exact: true }).click()
        await phone.locator('[data-screen="new"]').waitFor({ state: 'visible' })
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
