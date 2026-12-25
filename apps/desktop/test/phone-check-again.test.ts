import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, SESSION } from './helpers/queue-fixtures'

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')(
  'Check again on the phone asks the server, says why it could not, and sending works once it is back',
  async () => {
    const opened = handover([])
    const away = {
      ...opened,
      liveness: { ...opened.liveness, state: 'disconnected' as const },
    }
    const asked: string[] = []
    let answer = (): ReturnType<typeof handover> => {
      throw new Error("Couldn't reach the server.")
    }
    const access = await servePhoneOver({
      ...oneConversationHost(opened, 'fictional-check-again'),
      look: () => away,
      checkServerStatus: async (sessionId: string) => {
        asked.push(sessionId)
        return answer()
      },
    })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 320, height: 568 } })
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        const reason = phone.locator('[data-cy="send-blocked"]')
        await reason.getByText('Check again before sending.').waitFor()
        const again = reason.getByRole('button', { name: 'Check again', exact: true })
        await phone.locator('textarea').fill('Half a thought')

        await again.click()
        await phone.getByText("Couldn't reach the server.").waitFor()
        expect(asked).toEqual([SESSION])
        expect(await phone.locator('[data-cy="send-prompt"]').isDisabled()).toBe(true)

        // The host tells every page that shows it, and answers the one that asked.
        answer = () => {
          const { liveness } = opened
          access.publish({ kind: 'liveness', message: { sessionId: SESSION, liveness } })
          return opened
        }
        await again.click()
        await reason.waitFor({ state: 'detached' })
        expect(asked).toEqual([SESSION, SESSION])
        expect(await phone.locator('textarea').inputValue()).toBe('Half a thought')
        expect(await phone.locator('[data-cy="send-prompt"]').isEnabled()).toBe(true)
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
)
