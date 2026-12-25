import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, NOW, PENDING, SESSION } from './helpers/queue-fixtures'

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'a waiting card says how long it has waited, also when nothing new comes',
  async () => {
    const [, permission] = PENDING
    const card = {
      sessionId: SESSION,
      asked: permission!.event,
      at: NOW - 5 * 60_000,
      ordinal: permission!.ordinal,
      provider: 'claude',
      profileId: 'worker',
      cwd: '/work',
      hasACommander: false,
    }
    const host = oneConversationHost(handover([]), 'fictional-times')
    let looks = 0
    const personsQueue = () => {
      looks += 1
      return { ...host.personsQueue(), pendingCards: [card] }
    }
    // The page's clock is moved by hand, so the link must not count the minutes as silence.
    const access = await servePhoneOver({ ...host, personsQueue }, { beat: 3_600_000 })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.clock.install({ time: NOW })
        await phone.goto(access.scanUrl)
        await phone.getByText('5m ago').waitFor()
        const looked = looks
        await phone.clock.runFor(3 * 60_000)
        await phone.getByText('8m ago').waitFor()
        expect(looks).toBe(looked)
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
