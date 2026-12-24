import { chromium, type Page, type Route } from 'playwright'
import { expect, it, vi } from 'vitest'
import type { PhoneAccess } from '../src/main/phone/phone-access'
import { oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { askedOfAPerson, handover, routedProviderQuestion, SESSION } from './helpers/queue-fixtures'
import { deferred } from './helpers/test-timing'

const withBrowser = it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')
const WORDS = 'Water the fictional garden.'
const NOT_SENT = 'Not sent. Try again.'
const BOX = 'section[aria-label="Conversation"] textarea'

const todo = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_fictional', askedBy: 'sess_fictional_asker' }),
  () => 'Ada',
  undefined,
  { raisedBy: 'this-app', action: { text: 'Check the sample report.', files: [] } },
)

async function withAPhone(
  told: Record<string, unknown>,
  walk: (phone: Page, access: PhoneAccess) => Promise<void>,
): Promise<void> {
  const host = oneConversationHost(handover([]), 'fictional-not-sent')
  const queue = host.personsQueue()
  const access = await servePhoneOver({
    ...host,
    personsQueue: () => ({ ...queue, questions: { ...queue.questions, rows: [todo] } }),
    ...told,
  })
  try {
    const browser = await chromium.launch()
    try {
      const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
      phone.setDefaultTimeout(8_000)
      await phone.goto(access.scanUrl)
      await phone.getByTitle('· Connected').waitFor()
      await walk(phone, access)
    } finally {
      await browser.close()
    }
  } finally {
    await access.stop()
  }
}

async function openWithWords(phone: Page): Promise<void> {
  await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
  await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
  await phone.locator(BOX).fill(WORDS)
}

/** The next press of this kind waits on its way, as when the Mac falls asleep under it. */
async function holdTheNext(phone: Page, kind: string): Promise<Route> {
  const held = deferred<Route>()
  let holding = true
  await phone.route('**/api/command', (route) => {
    if (!holding || route.request().postDataJSON().kind !== kind) return route.continue()
    holding = false
    held.resolve(route)
  })
  return held.promise
}

async function linkAgain(phone: Page, access: PhoneAccess): Promise<void> {
  access.endLinks()
  await phone.getByTitle('· Disconnected').waitFor({ state: 'attached' })
  access.wake()
  await phone.getByTitle('· Connected').waitFor({ state: 'attached' })
}

withBrowser(
  'a message that never arrived says so beside the box, and Send again sends it once',
  async () => {
    const send = vi.fn(async () => {})
    await withAPhone({ send }, async (phone, access) => {
      await openWithWords(phone)
      const held = holdTheNext(phone, 'send')
      await phone.locator('[data-cy="send-prompt"]').click()
      const late = await held
      await linkAgain(phone, access)

      await phone.getByText(NOT_SENT, { exact: true }).waitFor()
      expect(await phone.locator(BOX).inputValue()).toBe(WORDS)
      expect(send).not.toHaveBeenCalled()

      await phone.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => phone.locator(BOX).inputValue()).toBe('')
      expect(await phone.getByText(NOT_SENT, { exact: true }).count()).toBe(0)
      // The first press comes after all, once the second has gone.
      const refused = phone.waitForResponse((reply) => reply.request() === late.request())
      await late.continue()
      expect((await refused).status()).toBe(410)
      expect(send).toHaveBeenCalledTimes(1)
    })
  },
  30_000,
)

withBrowser(
  'a message that arrived before its answer was lost is not offered again',
  async () => {
    const send = vi.fn(async () => {})
    await withAPhone({ send }, async (phone, access) => {
      await openWithWords(phone)
      const held = holdTheNext(phone, 'send')
      await phone.locator('[data-cy="send-prompt"]').click()
      const arrived = await held
      await arrived.fetch()
      expect(send).toHaveBeenCalledTimes(1)
      // Words added while the answer is awaited are not part of what went.
      await phone.locator(BOX).pressSequentially('\nAnd the pots.')
      await linkAgain(phone, access)
      await arrived.abort()

      await expect.poll(() => phone.locator(BOX).inputValue()).toBe('And the pots.')
      expect(await phone.getByText(NOT_SENT, { exact: true }).count()).toBe(0)
      expect(send).toHaveBeenCalledTimes(1)
    })
  },
  30_000,
)

withBrowser(
  'a message still being taken when the phone is back waits for its answer, whichever it is',
  async () => {
    const taking = deferred<void>()
    const send = vi.fn(() => taking.promise)
    await withAPhone({ send }, async (phone, access) => {
      await openWithWords(phone)
      await phone.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => send.mock.calls.length).toBe(1)
      await linkAgain(phone, access)
      await phone.getByText('Sending…', { exact: true }).waitFor()
      expect(await phone.locator('[data-cy="send-prompt"]').count()).toBe(0)

      taking.reject(new Error('The fictional agent has closed.'))
      await phone.getByText('The fictional agent has closed.').waitFor()
      expect(await phone.locator(BOX).inputValue()).toBe(WORDS)
      expect(send).toHaveBeenCalledTimes(1)
    })
  },
  30_000,
)

withBrowser(
  'a to-do answer that never arrived says so on its card, and can be given again once',
  async () => {
    const answerAction = vi.fn(async () => ({ outcome: 'taken' }))
    await withAPhone({ answerAction }, async (phone, access) => {
      await phone.getByRole('button', { name: /^Waiting on you/ }).click()
      const done = phone.locator('[data-cy="waiting-todo-done-req_fictional"]')
      const held = holdTheNext(phone, 'answerAction')
      await done.click()
      await held
      await linkAgain(phone, access)
      const said = phone.locator('[data-cy="waiting-todo-said-req_fictional"]')
      await expect.poll(() => said.textContent()).toContain(NOT_SENT)
      expect(answerAction).not.toHaveBeenCalled()
      await done.click()
      await expect.poll(() => answerAction.mock.calls.length).toBe(1)
    })
  },
  30_000,
)
