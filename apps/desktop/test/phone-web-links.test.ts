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

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'a link to a heading goes to its place in the message, or nowhere, and the page stays',
  async () => {
    const lines = (word: string) => Array.from({ length: 40 }, (_, line) => `${word} ${line}`)
    const text = [
      'Go to [the plan](#the-plan), [the second plan](#the-plan-1) or [nowhere](#missing).',
      ...lines('Before'),
      '## The plan!',
      ...lines('Between'),
      '## The plan',
      ...lines('After'),
    ].join('\n\n')
    const opened = handover([{ ordinal: 0, at: 1, event: { type: 'assistant_message', text } }])
    const access = await servePhoneOver(oneConversationHost(opened, 'fictional-heading-links'))
    try {
      const browser = await chromium.launch()
      try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
        const phone = await context.newPage()
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        const message = phone.locator('[data-cy="assistant-message"]')
        await message.waitFor()
        const address = phone.url()
        const inView = (heading: number) =>
          message
            .getByRole('heading', { level: 2 })
            .nth(heading)
            .evaluate((one) => {
              const { top, bottom } = one.getBoundingClientRect()
              return top >= 0 && bottom <= 844
            })

        for (const [name, seen] of [
          ['the plan', [true, false]],
          ['the second plan', [false, true]],
        ] as const) {
          await message.getByText(name, { exact: true }).click()
          await expect.poll(async () => [await inView(0), await inView(1)]).toEqual(seen)
        }
        const link = message.getByText('nowhere', { exact: true })
        await link.click()
        expect(await link.isVisible()).toBe(true)
        expect(context.pages()).toHaveLength(1)
        expect(phone.url()).toBe(address)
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
