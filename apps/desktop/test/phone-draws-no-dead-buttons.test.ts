import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type { PersonsQueue } from '../src/shared/persons-published'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { askedOfAPerson, handover, routedProviderQuestion, SESSION } from './helpers/queue-fixtures'

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  "a to-do's file is plain text on the phone, and a memory row has no way to a store it lacks",
  async () => {
    const todo = routedProviderQuestion(
      askedOfAPerson({ requestId: 'req_fictional', askedBy: 'sess_fictional_asker' }),
      () => 'Ada',
      undefined,
      {
        raisedBy: 'this-app',
        action: {
          text: 'Look at the menu page.',
          files: [{ resource: 'res_fictional', name: 'menu-page.png' }],
        },
      },
    )
    const event = { type: 'memory_loaded', index: '/sample/memory/MEMORY.md', beside: 2 }
    const opened = handover([{ ordinal: 1, at: 1, event }] as Parameters<typeof handover>[0])
    const host = oneConversationHost(opened, 'fictional-no-dead-buttons')
    const queue = host.personsQueue()
    const personsQueue = (): PersonsQueue => ({
      ...queue,
      questions: { ...queue.questions!, rows: [todo] },
    })
    const access = await servePhoneOver({ ...host, personsQueue })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: /^Waiting on you/ }).click()
        await phone.getByText('menu-page.png', { exact: true }).waitFor()
        expect(await phone.getByRole('button', { name: 'menu-page.png' }).count()).toBe(0)

        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        await phone.locator('[data-cy="memory-loaded-path"]').waitFor()
        expect(await phone.getByRole('button', { name: 'Memory store' }).count()).toBe(0)
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
