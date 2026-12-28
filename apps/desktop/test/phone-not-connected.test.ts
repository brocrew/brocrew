import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { askedOfAPerson, handover, routedProviderQuestion, SESSION } from './helpers/queue-fixtures'

const TRYING = 'Not connected. Trying again…'
const NEXT_STEP = 'Not connected. If this lasts, scan the QR code again from your computer.'

const todo = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_fictional', askedBy: 'sess_fictional_asker' }),
  () => 'Ada',
  undefined,
  { raisedBy: 'this-app', action: { text: 'Check the sample report.', files: [] } },
)

/** Taps into the box and selects all of it, as a person does before Copy. */
async function selectedIn(phone: Page, box: string): Promise<string> {
  await phone.locator(box).click()
  await phone.keyboard.press('ControlOrMeta+a')
  return phone
    .locator(box)
    .evaluate((field: { value: string; selectionStart: number; selectionEnd: number }) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    )
}

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1').each(['restarted', 'asleep'] as const)(
  'with BroCrew %s the phone says what to do once it stays away, and what was typed can still be copied but not sent',
  async (gone) => {
    const host = oneConversationHost(handover([]), 'fictional-not-connected')
    const queue = host.personsQueue()
    const access = await servePhoneOver({
      ...host,
      personsQueue: () => ({ ...queue, questions: { ...queue.questions, rows: [todo] } }),
    })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.clock.install()
        await phone.goto(access.scanUrl)
        await phone.locator('[data-cy="waiting-todo-add-note-req_fictional"]').click()
        const note = '[data-cy="waiting-todo-note-req_fictional"]'
        await phone.locator(note).fill('Half a note')
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        const box = 'section[aria-label="Conversation"] textarea'
        await phone.locator(box).fill('Half a thought')
        expect(await phone.getByText(NEXT_STEP).count()).toBe(0)

        const pressed: string[] = []
        phone.on('request', (request) => {
          if (request.method() === 'POST') pressed.push(request.url())
        })
        if (gone === 'restarted') await access.stop()
        else access.endLinks()
        // A computer that is only gone for a moment asks nobody to scan again.
        await phone.getByText(TRYING).waitFor()
        await phone.clock.fastForward(15_000)
        expect(await phone.getByText(NEXT_STEP).count()).toBe(0)
        await phone.clock.fastForward(6_000)
        await phone.getByText(NEXT_STEP).waitFor()
        // Looked at again, it may be back at once, so the wait counts anew.
        await phone.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        await phone.getByText(TRYING).waitFor()
        await phone.clock.fastForward(21_000)
        await phone.getByText(NEXT_STEP).waitFor()

        expect(await selectedIn(phone, box)).toBe('Half a thought')
        await phone.locator('[data-cy="send-prompt"]').click()
        await phone.locator(box).press('ControlOrMeta+Enter')
        await phone.locator('.header-back').click()
        await phone.getByRole('button', { name: /^Waiting on you/ }).click()
        expect(await selectedIn(phone, note)).toBe('Half a note')
        await phone.locator('[data-cy="waiting-todo-done-req_fictional"]').click()
        expect(pressed).toEqual([])
        if (gone === 'restarted') return

        access.wake()
        await phone.getByTitle('Computer · Connected', { exact: true }).waitFor()
        expect(await phone.locator('.phone-stale').count()).toBe(0)
        expect(await phone.locator(note).inputValue()).toBe('Half a note')
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
