import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, SESSION } from './helpers/queue-fixtures'

const SITE = 'https://example.com'
const TEXT = [
  `A named one: [the plan](${SITE}/named).`,
  `A bare one: ${SITE}/bare`,
  `An angled one: <${SITE}/angled>`,
  `| Where |\n| --- |\n| [a row](${SITE}/row) |`,
].join('\n\n')

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'every web link opens beside the phone page, which keeps its place and what was typed',
  async () => {
    const opened = handover([
      { ordinal: 0, at: 1, event: { type: 'assistant_message', text: TEXT } },
    ])
    const access = await servePhoneOver(oneConversationHost(opened, 'fictional-web-links'))
    try {
      const browser = await chromium.launch()
      try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
        await context.route(`${SITE}/**`, (route) =>
          route.fulfill({ contentType: 'text/html', body: '<title>A fictional site</title>' }),
        )
        const phone = await context.newPage()
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        await phone.locator('[data-cy="assistant-message"]').waitFor()
        const box = phone.locator('section[aria-label="Conversation"] textarea')
        await box.fill('Half a thought')
        const page = phone.url()

        const links = phone.locator(`a[href^="${SITE}"]`)
        const targets = await links.evaluateAll((all) =>
          all.map((one) => (one as unknown as { href: string }).href),
        )
        expect(targets.sort()).toEqual(
          ['angled', 'bare', 'named', 'row'].map((path) => `${SITE}/${path}`),
        )
        for (const target of targets) {
          const [site] = await Promise.all([
            context.waitForEvent('page', { timeout: 8_000 }),
            phone.locator(`a[href="${target}"]`).click(),
          ])
          await site.waitForLoadState()
          expect(site.url()).toBe(target)
          expect(await site.evaluate('window.opener')).toBeNull()
          await site.close()
        }
        expect(phone.url()).toBe(page)
        expect(await box.inputValue()).toBe('Half a thought')
        expect(await phone.getByTitle('· Connected').count()).toBe(1)
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
