import { chromium, type Page } from 'playwright'
import { expect, it, vi } from 'vitest'
import type { PhoneAccess } from '../src/main/phone/phone-access'
import type { ListingAnswer } from '../src/shared/listing-published'
import { listed, oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import { askedOfAPerson, handover, routedProviderQuestion, SESSION } from './helpers/queue-fixtures'
import { deferred } from './helpers/test-timing'

const withBrowser = it.skipIf(process.env.BROCREW_TEST_PHONE !== '1')
const WORDS = 'Water the fictional garden.'
const OTHER = 'sess_fictional_other'
const BOX = 'section[aria-label="Conversation"] textarea'

const question = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_fictional_question', askedBy: 'sess_fictional_asker' }),
  () => 'Ada',
  undefined,
  {
    raisedBy: 'this-app',
    asked: {
      prompt: 'What should we plant first?',
      context: null,
      passedUp: false,
      parts: [{ id: 'answer', prompt: 'What should we plant first?', options: [] }],
    },
  },
)
const todo = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_fictional_todo', askedBy: 'sess_fictional_asker' }),
  () => 'Ada',
  undefined,
  { raisedBy: 'this-app', action: { text: 'Check the sample report.', files: [] } },
)

async function withAPhone(
  told: Record<string, unknown>,
  walk: (phone: Page, access: PhoneAccess) => Promise<void>,
): Promise<void> {
  const opened = handover([])
  const host = oneConversationHost(opened, 'fictional-reload')
  const queue = host.personsQueue()
  const access = await servePhoneOver({
    ...host,
    look: (sessionId: string) => ({ ...opened, sessionId }),
    listConversations: (): ListingAnswer => ({
      ...host.listConversations(),
      resumable: [SESSION, OTHER].map((sessionId) => ({
        ...listed(opened, opened.cwd),
        sessionId,
      })),
      unresumable: [],
    }),
    personsQueue: () => ({ ...queue, questions: { ...queue.questions, rows: [question, todo] } }),
    ...told,
  })
  try {
    const browser = await chromium.launch()
    try {
      const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
      phone.setDefaultTimeout(8_000)
      await phone.goto(access.scanUrl)
      await connected(phone)
      await walk(phone, access)
    } finally {
      await browser.close()
    }
  } finally {
    await access.stop()
  }
}

const connected = (phone: Page) => phone.getByTitle('· Connected').waitFor({ state: 'attached' })

async function reload(phone: Page): Promise<void> {
  await phone.reload()
  await connected(phone)
}

async function leaveAndComeBack(phone: Page): Promise<void> {
  await phone.goto('about:blank')
  await phone.goBack()
  await connected(phone)
}

async function open(phone: Page, id: string): Promise<void> {
  await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
  await phone.locator(`[data-cy="open-session-${id}"]`).click()
  await phone.locator(BOX).waitFor()
}

const inTheBox = (phone: Page) => phone.locator(BOX).inputValue()

withBrowser(
  'words typed in a conversation are there again after a reload, there only, until deleted',
  async () => {
    await withAPhone({}, async (phone) => {
      await open(phone, SESSION)
      await phone.locator(BOX).fill(WORDS)
      await reload(phone)
      await open(phone, SESSION)
      expect(await inTheBox(phone)).toBe(WORDS)

      await leaveAndComeBack(phone)
      await open(phone, OTHER)
      expect(await inTheBox(phone)).toBe('')
      await phone.locator('.header-back').click()
      await open(phone, SESSION)
      expect(await inTheBox(phone)).toBe(WORDS)

      await phone.locator(BOX).fill('')
      await reload(phone)
      await open(phone, SESSION)
      expect(await inTheBox(phone)).toBe('')
    })
  },
  30_000,
)

withBrowser(
  'an answer typed on a question and a note typed on a to-do are there again after a reload',
  async () => {
    await withAPhone({}, async (phone) => {
      const waiting = () => phone.getByRole('button', { name: /^Waiting on you/ }).click()
      const answer = phone.locator('[data-cy="question-box"]')
      const note = phone.locator('[data-cy="waiting-todo-note-req_fictional_todo"]')
      await waiting()
      await answer.fill(WORDS)
      await phone.locator('[data-cy="waiting-todo-add-note-req_fictional_todo"]').click()
      await note.fill('The fictional report is fine.')
      await reload(phone)
      await waiting()
      expect(await answer.inputValue()).toBe(WORDS)
      expect(await note.inputValue()).toBe('The fictional report is fine.')
    })
  },
  30_000,
)

withBrowser(
  'a message that was sent does not come back into the box',
  async () => {
    const send = vi.fn(async () => {})
    await withAPhone({ send }, async (phone) => {
      await open(phone, SESSION)
      await phone.locator(BOX).fill(WORDS)
      await phone.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => inTheBox(phone)).toBe('')
      await reload(phone)
      await open(phone, SESSION)
      expect(await inTheBox(phone)).toBe('')
      expect(send).toHaveBeenCalledTimes(1)
    })
  },
  30_000,
)

withBrowser(
  'a message still being taken at the reload is waited for, and only the words added stay',
  async () => {
    const taking = deferred<void>()
    const send = vi.fn(() => taking.promise)
    await withAPhone({ send }, async (phone) => {
      await open(phone, SESSION)
      await phone.locator(BOX).fill(WORDS)
      await phone.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => send.mock.calls.length).toBe(1)
      await phone.locator(BOX).pressSequentially('\nAnd the pots.')
      await reload(phone)
      await open(phone, SESSION)
      await phone.getByText('Sending…', { exact: true }).waitFor()
      expect(await phone.locator('[data-cy="send-prompt"]').count()).toBe(0)
      taking.resolve()
      await expect.poll(() => inTheBox(phone)).toBe('And the pots.')
      expect(send).toHaveBeenCalledTimes(1)
    })
  },
  30_000,
)

withBrowser(
  'a whole replacement after reload survives the pending Send and a second reload',
  async () => {
    const taking = deferred<void>()
    const send = vi.fn(() => taking.promise)
    await withAPhone({ send }, async (phone) => {
      await open(phone, SESSION)
      await phone.locator(BOX).fill('Ok')
      await phone.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => send.mock.calls.length).toBe(1)
      await reload(phone)
      await open(phone, SESSION)
      await phone.getByText('Sending…', { exact: true }).waitFor()
      await phone.locator(BOX).fill('Okay, then continue.')
      await reload(phone)
      await open(phone, SESSION)
      await phone.getByText('Sending…', { exact: true }).waitFor()
      taking.resolve()
      await phone.locator('[data-cy="send-prompt"]').waitFor()
      expect(await inTheBox(phone)).toBe('Okay, then continue.')
      expect(send).toHaveBeenCalledTimes(1)
    })
  },
  30_000,
)

withBrowser(
  'a message the reload cut off says it was not sent, and Send again sends it once',
  async () => {
    const send = vi.fn(async () => {})
    await withAPhone({ send }, async (phone) => {
      await open(phone, SESSION)
      await phone.locator(BOX).fill(WORDS)
      let cut = false
      await phone.route('**/api/command', (route) => {
        if (cut || route.request().postDataJSON().kind !== 'send') return route.continue()
        cut = true
      })
      await phone.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => cut).toBe(true)
      await reload(phone)
      await open(phone, SESSION)
      await phone.getByText('Not sent. Try again.', { exact: true }).waitFor()
      expect(await inTheBox(phone)).toBe(WORDS)
      expect(send).not.toHaveBeenCalled()
      await phone.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => inTheBox(phone)).toBe('')
      expect(send).toHaveBeenCalledTimes(1)
    })
  },
  30_000,
)
