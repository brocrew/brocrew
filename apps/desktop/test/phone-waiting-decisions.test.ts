import { chromium } from 'playwright'
import { expect, it, vi } from 'vitest'
import type { InstructionAskWaiting } from '../src/shared/own-instructions'
import type { PersonsQueue } from '../src/shared/persons-published'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { handover, PENDING, SESSION } from './helpers/queue-fixtures'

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

        await press.dblclick()
        await expect.poll(() => decide.mock.calls.length).toBe(1)
        expect(decide.mock.calls[0]?.slice(0, args.length)).toEqual(args)
        await press.waitFor({ state: 'detached' })
        expect(decide).toHaveBeenCalledTimes(1)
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
  'a card that came up while the phone was away can be taken over and answered there',
  async () => {
    // Quiet when it was opened, so no window holds it; it asks while the phone has no link.
    let asks = false
    const claims: boolean[] = []
    const look = (_id: string, _sink: unknown, claim: boolean) => {
      claims.push(claim)
      const opened = handover(asks ? [PENDING[1]!] : [])
      return asks && claim ? opened : { ...opened, handover: 'recorded' }
    }
    const respondPermission = vi.fn(() => taken)
    const host = oneConversationHost(handover([]), 'fictional-take-over')
    const access = await servePhoneOver({ ...host, look, respondPermission })
    try {
      const browser = await chromium.launch()
      try {
        const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
        phone.setDefaultTimeout(8_000)
        await phone.goto(access.scanUrl)
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        const conversation = phone.locator('section[aria-label="Conversation"]')
        await conversation.locator('textarea').waitFor()
        access.endLinks()
        await phone.getByTitle('· Disconnected').waitFor({ state: 'attached' })
        asks = true
        access.wake()

        await conversation.locator('[data-cy$="-take-it-over"]').click()
        await expect.poll(() => claims.at(-1)).toBe(true)
        await conversation.locator('[data-permission-decision="allow"]').click()
        await expect.poll(() => respondPermission.mock.calls.length).toBe(1)
      } finally {
        await browser.close()
      }
    } finally {
      await access.stop()
    }
  },
  30_000,
)
