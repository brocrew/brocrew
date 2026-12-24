import { chromium } from 'playwright'
import { expect, it, vi } from 'vitest'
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

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1').each([
  ['Water the beds.', 'cancel-queued', 'cancelQueuedMessage'],
  ['stop', 'stop-queued', 'takeBackAndStop'],
] as const)(
  'a waiting message that says "%s" is taken back from the phone with %s',
  async (text, button, asked) => {
    const events = [
      { type: 'user_turn', text: 'Plan the garden.' },
      { type: 'status', state: 'working' },
      { type: 'message_queued', messageId: 'msg_fictional', kind: 'work', text },
    ]
    const entries = events.map((event, index) => ({ ordinal: index + 1, at: Date.now(), event }))
    const opened = handover(entries as Parameters<typeof handover>[0])
    const takeBack = vi.fn(async () => {})
    const access = await servePhoneOver({
      ...oneConversationHost(opened, 'fictional-waiting-message'),
      [asked]: takeBack,
    })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        await phone.locator(`[data-cy="${button}"]`).click()
        await expect.poll(() => takeBack.mock.calls.length).toBe(1)
        expect(takeBack.mock.calls[0]?.slice(0, 2)).toEqual([SESSION, 'msg_fictional'])
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
