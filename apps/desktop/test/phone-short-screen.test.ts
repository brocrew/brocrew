import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover } from './helpers/queue-fixtures'

interface Seen {
  field: { top: number; bottom: number }
  button: { top: number; bottom: number }
  fieldShown: boolean
  hit: boolean
  backShown: boolean
  connection: string | null
  centre: { x: number; y: number }
  height: number
  cap: number
  scrolls: boolean
}

const draft = Array.from(
  { length: 40 },
  (_, line) => `Line ${line + 1} of a fictional draft that runs long.`,
).join('\n')

// 520 px tall is a phone with its keyboard open; 844 px is the same phone with it closed.
it.skipIf(process.env.BROCREW_TEST_PHONE !== '1').each([520, 844])(
  'a long draft keeps Send on a 390 by %i px screen',
  async (height) => {
    const opened = handover([
      { ordinal: 0, at: 1, event: { type: 'assistant_message', text: 'Earlier fictional reply' } },
    ])
    let sent: string | undefined
    const host = {
      ...oneConversationHost(opened, 'fictional-short-screen'),
      send(_sessionId: string, text: string) {
        sent = text
      },
    }
    const access = await servePhoneOver(host)
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height } })
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByText('Mac · Connected', { exact: true }).waitFor()
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone
          .getByRole('region', { name: 'Conversations' })
          .getByRole('button', { name: /worker/i })
          .click()
        const box = phone.locator('[data-cy="prompt-input"]')
        await box.fill(draft)
        await box.focus()
        await phone.evaluate(
          'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))',
        )

        // Measured where it sits, with nothing scrolled into view on the test's behalf. A box
        // inside the window can still sit under the nav or be cut off by its page.
        const seen = (await phone.evaluate(`(() => {
          const input = document.querySelector('[data-cy="prompt-input"]')
          const send = document.querySelector('[data-cy="send-prompt"]')
          const back = document.querySelector('[data-screen="conversation"] .phone-back')
          const line = document.querySelector('.phone-connection')
          const said = line.getBoundingClientRect()
          const field = input.getBoundingClientRect()
          const button = send.getBoundingClientRect()
          const x = button.left + button.width / 2
          const y = button.top + button.height / 2
          return {
            field: { top: field.top, bottom: field.bottom },
            button: { top: button.top, bottom: button.bottom },
            fieldShown: document.elementFromPoint(field.left + 8, field.bottom - 2) === input,
            hit: send.contains(document.elementFromPoint(x, y)),
            backShown: back.getBoundingClientRect().top >= 0,
            connection:
              said.height > 0 && line.contains(document.elementFromPoint(said.left + 4, said.top + said.height / 2))
                ? line.textContent.trim()
                : null,
            centre: { x, y },
            height: input.offsetHeight,
            cap: parseFloat(getComputedStyle(input).maxHeight),
            scrolls: input.scrollHeight > input.clientHeight,
          }
        })()`)) as Seen
        const at = JSON.stringify(seen)
        expect(seen.field.top, at).toBeGreaterThanOrEqual(0)
        expect(seen.field.bottom, at).toBeLessThanOrEqual(height)
        expect(seen.button.top, at).toBeGreaterThanOrEqual(0)
        expect(seen.button.bottom, at).toBeLessThanOrEqual(height)
        expect(seen.fieldShown, at).toBe(true)
        expect(seen.hit, at).toBe(true)
        expect(seen.height, at).toBeLessThanOrEqual(seen.cap)
        expect(seen.scrolls, at).toBe(true)
        expect(seen.backShown, at).toBe(true)
        expect(seen.connection, at).toBe('Mac · Connected')

        await phone.mouse.click(seen.centre.x, seen.centre.y)
        await expect.poll(() => sent).toBe(draft)
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
