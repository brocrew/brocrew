import { chromium } from 'playwright'
import { expect, it, vi } from 'vitest'
import type { InstructionAskWaiting } from '../src/shared/own-instructions'
import type { PersonsQueue } from '../src/shared/persons-published'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover } from './helpers/queue-fixtures'

const at = Date.now() - 600_000
const lead = { giver: 'sess_fictional_lead', giverName: 'Lead' }
const walked = <Row>(row: Row) => ({
  rows: [row],
  walk: 'every-conversation-that-was-given-work' as const,
  ledgers: 1,
  rowsUnread: 0,
})
const stopped = walked({
  ...lead,
  piece: 'work_fictional_form',
  label: 'W4.1',
  title: 'Check the contact form',
  holder: 'sess_fictional_quill',
  holderName: 'Quill',
  at,
})
const instructionAsks = {
  rows: [
    {
      asked: {
        type: 'instruction_proposed',
        askId: 'iprop_fictional',
        ask: 'propose',
        about: 'writer',
        proposedBy: 'lead',
        text: 'Always show prices with two decimals.',
        why: 'two pages showed prices differently',
      },
      conversation: 'sess_fictional_lead',
      at,
    } as InstructionAskWaiting,
  ],
  rowsUnread: 0,
}
const taken = { outcome: 'taken' }
const ended = { ok: true, label: 'W4.1', briefNeverDelivered: false, askedItsTurnToStop: false }

it.skipIf(process.env.BROCREW_TEST_PHONE !== '1').each([
  ['waiting-ask-approve-iprop_fictional', 'decideInstruction', taken, ['iprop_fictional', true]],
  ['waiting-ask-refuse-iprop_fictional', 'decideInstruction', taken, ['iprop_fictional', false]],
  ['waiting-stopped-take-back-work_fictional_form', 'takeBackForAPerson', ended, ['W4.1']],
  ['waiting-stopped-close-work_fictional_form', 'closeForAPerson', ended, ['work_fictional_form']],
] as const)(
  '%s on the phone reaches %s once, and a lost press is said',
  async (button, asked, answer, args) => {
    let over = false
    const decide = vi.fn<(...asked: unknown[]) => Promise<unknown>>(async () => {
      over = true
      return answer
    })
    const host = oneConversationHost(handover([]), 'fictional-decisions')
    const personsQueue = (): PersonsQueue => ({
      ...host.personsQueue(),
      ...(over ? {} : { stopped, instructionAsks }),
    })
    const access = await servePhoneOver({ ...host, personsQueue, [asked]: decide })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: /^Waiting on you/ }).click()
        const press = phone.locator(`[data-cy="${button}"]`)
        await press.waitFor()

        // The press is lost on its way, and the phone links again.
        const kinds = /decideInstruction|takeBackWork|closeWork/
        let lost = false
        await phone.route('**/api/command', (route) => {
          if (lost || !kinds.test(route.request().postDataJSON().kind)) return route.continue()
          lost = true
        })
        await press.click()
        await expect.poll(() => lost).toBe(true)
        access.endLinks()
        await phone.getByTitle('· Disconnected').waitFor({ state: 'attached' })
        access.wake()
        await phone.getByText(/^(Not sent|Not taken back|That piece did not close)\. Try/).waitFor()
        expect(decide).not.toHaveBeenCalled()

        await press.click()
        await expect.poll(() => decide.mock.calls.length).toBe(1)
        expect(decide.mock.calls[0]?.slice(0, args.length)).toEqual(args)
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
