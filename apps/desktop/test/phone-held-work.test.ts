import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import type { WhatEachConversationIsWaitingOn } from '../src/shared/task-contracts'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, SESSION } from './helpers/queue-fixtures'
import { deferred } from './helpers/test-timing'

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'reads held work independently and follows stalls and resumptions through work notices',
  async () => {
    const first = deferred<WhatEachConversationIsWaitingOn>()
    let reading: WhatEachConversationIsWaitingOn = {
      readAt: 1,
      conversations: [
        {
          conversation: SESSION,
          identity: 'worker',
          waiting: null,
          work: { state: 'stalled' },
        },
      ],
      rowsUnread: 0,
    }
    let reads = 0
    const access = await servePhoneOver({
      ...oneConversationHost(handover([]), 'fictional-held-work'),
      readForWindow: <T>(read: () => T) => read(),
      whatEachConversationIsWaitingOn: () => {
        reads += 1
        return reads === 1 ? first.promise : reading
      },
    })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByTitle('Computer · Connected', { exact: true }).waitFor()
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        const state = phone.locator('[data-screen="conversation"] [data-cy="session-status"]')
        access.publish({
          kind: 'states',
          message: {
            moved: [{ conversation: SESSION, state: { is: 'idle' } }],
            kept: [],
            published: { epoch: { run: 'fictional-held-work', n: 0 }, seq: 2 },
          },
        })
        await expect.poll(() => state.textContent()).toBe('Idle')
        first.resolve(reading)
        await expect.poll(() => state.textContent()).toBe('Not being worked on')
        reading = { ...reading, conversations: [{ ...reading.conversations[0]!, work: null }] }
        access.publish({ kind: 'change', message: { what: 'work' } })
        await expect.poll(() => state.textContent()).toBe('Idle')
        reading = {
          ...reading,
          conversations: [{ ...reading.conversations[0]!, work: { state: 'stalled' } }],
        }
        access.publish({ kind: 'change', message: { what: 'work' } })
        await expect.poll(() => state.textContent()).toBe('Not being worked on')
      } finally {
        await browser.close()
      }
    } finally {
      first.resolve(reading)
      await access.stop()
    }
  },
  30_000,
)
