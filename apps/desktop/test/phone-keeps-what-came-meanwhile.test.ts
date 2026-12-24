import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { HistoryWindow } from '../src/shared/runtime-ipc'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, SESSION } from './helpers/queue-fixtures'
import { deferred } from './helpers/test-timing'

const NEWEST = 12_499
const PAGE = 2_500

/** One row in a hundred; the others draw nothing, so that thousands of entries stay quick. */
const entry = (ordinal: number) => ({
  ordinal,
  at: 1_800_000_000_000 + ordinal,
  event: (ordinal % 100 === 0
    ? { type: 'assistant_message', text: `Note ${ordinal}` }
    : { type: 'status', state: 'idle' }) as TranscriptEvent,
})
const before = (end: number): HistoryWindow => ({
  entries: Array.from({ length: PAGE }, (_, index) => entry(end - PAGE + index)),
  from: end - PAGE,
  hasOlder: true,
  turnAligned: true,
})

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'what is said while Jump to latest reads the newest page is on the phone page afterwards',
  async () => {
    const opened = { ...handover([]), history: before(NEWEST + 1) }
    let next = NEWEST + 1
    const say = (event: TranscriptEvent) =>
      access.publish({
        kind: 'event',
        message: { ...entry(next++), sessionId: SESSION, event },
      })
    const access = await servePhoneOver({
      ...oneConversationHost(opened, 'fictional-meanwhile'),
      earlierHistory: (_: string, end: number) => before(end),
      latestHistory: () => before(NEWEST + 1),
      send: async (_: string, text: string) => say({ type: 'user_turn', text }),
    })
    const browser = await chromium.launch()
    try {
      const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
      phone.setDefaultTimeout(8_000)
      const [read, land] = [deferred<void>(), deferred<void>()]
      await phone.route('**/api/command', async (route) => {
        if (route.request().postDataJSON().kind !== 'latestHistory') return route.continue()
        const response = await route.fetch()
        read.resolve()
        await land.promise
        await route.fulfill({ response })
      })
      await phone.goto(access.scanUrl)
      await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
      await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
      await phone.getByText('Note 12400', { exact: true }).waitFor()
      for (const first of [7_500, 5_000]) {
        await phone.locator('[data-cy="load-older"]').click()
        await phone.getByText(`Note ${first}`, { exact: true }).waitFor()
      }
      expect(await phone.getByText('Note 12400', { exact: true }).count()).toBe(0)

      await phone.locator('[data-cy="jump-to-latest"]').click()
      await read.promise
      await phone.locator('section[aria-label="Conversation"] textarea').fill('And then?')
      await phone.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => next).toBe(NEWEST + 2)
      say({ type: 'assistant_message', text: 'Then you water it.' })
      await phone.waitForTimeout(500)
      land.resolve()

      await phone.getByText('Note 12400', { exact: true }).waitFor()
      await phone.getByText('Then you water it.', { exact: true }).waitFor()
      expect(await phone.getByText('And then?', { exact: true }).count()).toBe(1)
    } finally {
      await browser.close()
      await access.stop()
    }
  },
  40_000,
)
