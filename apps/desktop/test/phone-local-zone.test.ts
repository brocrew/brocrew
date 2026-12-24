import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type { LocalZone } from '../src/shared/local-time'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, SESSION } from './helpers/queue-fixtures'

const HOUR = 3_600_000
const at = (hours: number): LocalZone => ({ before: hours * HOUR, changes: [], rule: null })

// Chromium's own zone data puts Casablanca at +01:00; the Mac's says +00:00.
it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  "the phone says a time on the Mac's clock and follows the Mac's zone",
  async () => {
    const said = Date.UTC(2026, 11, 10, 12, 0)
    const opened = handover([
      { ordinal: 0, at: said, event: { type: 'assistant_message', text: 'A fictional reply' } },
    ])
    let mac = at(0)
    const access = await servePhoneOver(oneConversationHost(opened, 'fictional-zone'), {
      localZone: () => mac,
    })
    try {
      const browser = await chromium.launch()
      try {
        const context = await browser.newContext({
          timezoneId: 'Africa/Casablanca',
          locale: 'en-GB',
          viewport: { width: 390, height: 844 },
        })
        const phone = await context.newPage()
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByTitle('Computer · Connected', { exact: true }).waitFor()
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone
          .getByRole('region', { name: 'Conversations' })
          .locator(`[data-cy="open-session-${SESSION}"]`)
          .click()
        const reply = phone.locator('[data-cy="assistant-message"]')
        await reply.waitFor()
        const shown = () => reply.getAttribute('data-at')

        expect(await phone.evaluate(`new Date(${said}).getHours()`)).toBe(13)
        await expect.poll(shown).toBe('12:00')

        mac = at(2)
        access.publish({ kind: 'zone', zone: mac })
        await expect.poll(shown).toBe('14:00')

        // A new link reads the zone again.
        mac = at(3)
        access.endLinks()
        access.wake()
        await expect.poll(shown).toBe('15:00')
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
