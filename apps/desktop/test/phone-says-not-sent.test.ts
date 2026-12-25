import { chromium, type Page, type Route } from 'playwright'
import { expect, it, vi } from 'vitest'
import type { PhoneAccess } from '../src/main/phone/phone-access'
import { listed, oneConversationHost, servePhoneOver } from './helpers/phone-fixtures'
import {
  askedOfAPerson,
  handover,
  PENDING,
  REQUEST,
  routedProviderQuestion,
  SESSION,
} from './helpers/queue-fixtures'
import { createdSession } from './lib/created-session'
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
  'a suggested answer is sent past the box, and one that never arrived is put into it',
  async () => {
    const asks = {
      type: 'assistant_message',
      text: 'Which bed first?',
      questions: [{ title: 'Which bed first?', options: ['North', 'South'] }],
    }
    const entries = [{ ordinal: 1, at: 1, event: asks }]
    const opened = handover(entries as Parameters<typeof handover>[0])
    const send = vi.fn<(...sent: unknown[]) => Promise<void>>(async () => {})
    await withAPhone({ look: () => opened, send }, async (phone, access) => {
      await openWithWords(phone)
      const north = phone.locator('[data-cy="asked-choice"]').filter({ hasText: 'North' })
      const held = holdTheNext(phone, 'send')
      await north.click()
      await held
      await linkAgain(phone, access)
      await phone.getByText(NOT_SENT, { exact: true }).waitFor()
      expect(await phone.locator(BOX).inputValue()).toBe(`${WORDS}\n\nNorth`)
      expect(send).not.toHaveBeenCalled()

      await phone.locator(BOX).fill(WORDS)
      await phone.reload()
      await phone.getByTitle('· Connected').waitFor({ state: 'attached' })
      await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
      await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
      await north.click()
      await expect.poll(() => send.mock.calls.length).toBe(1)
      expect(send.mock.calls[0]?.slice(0, 2)).toEqual([SESSION, 'North'])
      expect(await phone.locator(BOX).inputValue()).toBe(WORDS)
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

withBrowser(
  'a permission for a conversation the phone holds says on its card that the press was lost',
  async () => {
    const respondPermission = vi.fn(() => ({ outcome: 'taken' }))
    const permission = PENDING[1]!
    const card = {
      sessionId: SESSION,
      asked: permission.event,
      at: permission.at,
      ordinal: permission.ordinal,
      provider: 'claude',
      profileId: 'worker',
      cwd: '/work/worker',
      hasACommander: false,
    }
    const opened = handover([permission])
    const base = oneConversationHost(opened, 'fictional-held-permission')
    await withAPhone(
      {
        respondPermission,
        look: () => opened,
        personsQueue: () => ({ ...base.personsQueue(), pendingCards: [card] }),
      },
      async (phone, access) => {
        await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
        await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
        await phone.locator(BOX).waitFor()
        await phone.locator('.header-back').click()
        await phone.getByRole('button', { name: /^Waiting on you/ }).click()
        const waiting = phone.locator('section[aria-label="Waiting on you"]')
        const allow = waiting.locator('[data-permission-decision="allow"]')
        const held = holdTheNext(phone, 'respondPermission')
        await allow.click()
        await held
        await linkAgain(phone, access)
        await waiting.getByText('answer not sent. Send it again.').waitFor()
        expect(respondPermission).not.toHaveBeenCalled()
        await allow.click()
        await expect.poll(() => respondPermission.mock.calls.length).toBe(1)
        expect(respondPermission.mock.calls[0]).toEqual(expect.arrayContaining([SESSION, REQUEST]))
      },
    )
  },
  30_000,
)

const NEW = 'sess_fictional_new'
function aStart() {
  const connection = 'claude:api-key'
  const model = 'fictional-model'
  return {
    providerLaunchChoices: () => ({
      list: {
        provider: 'claude',
        models: [],
        notAsked: null,
        lastPicked: { model, effort: null },
        startsOn: null,
        standIn: null,
      },
      auth: { state: 'usable', login: 'api-key', loginBehindTheKey: true, expiresAt: null },
      ready: true,
      defaultConnectionId: connection,
      defaultModel: { model, effort: null },
      defaultModelToSend: null,
    }),
    resolveProviderLaunch: () => ({
      provider: 'claude',
      pickerProvider: 'claude',
      connectionId: connection,
      readiness: [{ provider: 'claude', ready: true }],
    }),
    agentIdentities: () => ({
      identities: [],
      foldersWithoutARow: [],
      use: [],
      defaultApprovalMode: 'ask',
      externalMcpServers: [],
    }),
    providerConnections: () => [],
    connectionReads: () => ({ kinds: () => [], list: () => [] }),
    afterALaunch: async () => {},
    createSession: vi.fn(async () => createdSession({ sessionId: NEW })),
    look: () => ({ ...handover([]), sessionId: NEW }),
  }
}

withBrowser.each([
  ['its start never arrived', 'createSession', 1],
  ['its first message never arrived', 'send', 1],
] as const)(
  'a new conversation keeps its words and says so when %s',
  async (_when, kind, starts) => {
    const send = vi.fn(async () => {})
    const start = aStart()
    await withAPhone({ ...start, send }, async (phone, access) => {
      await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
      await phone.getByRole('button', { name: 'New', exact: true }).click()
      const page = phone.locator('[data-screen="new"]')
      await page.locator('textarea').fill(WORDS)
      const held = holdTheNext(phone, kind)
      await page.locator('[data-cy="send-prompt"]').click()
      await held
      await linkAgain(phone, access)

      const screen = kind === 'send' ? phone.locator('[data-screen="conversation"]') : page
      await screen.getByText(NOT_SENT, { exact: true }).waitFor()
      expect(await screen.locator('textarea').inputValue()).toBe(WORDS)
      expect(send).not.toHaveBeenCalled()

      await screen.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => send.mock.calls.length).toBe(1)
      expect(start.createSession).toHaveBeenCalledTimes(starts)
    })
  },
  30_000,
)

withBrowser(
  'a new conversation shows its first message at once, and the New page takes the next one',
  async () => {
    await withAPhone({ ...aStart(), send: async () => {} }, async (phone, access) => {
      await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
      await phone.getByRole('button', { name: 'New', exact: true }).click()
      const page = phone.locator('[data-screen="new"]')
      await page.locator('textarea').fill(WORDS)
      const held = holdTheNext(phone, 'send')
      await page.locator('[data-cy="send-prompt"]').click()
      const onItsWay = await held
      const said = phone.locator('[data-cy="transcript"]').getByText(WORDS, { exact: true })
      const sending = phone.locator('[data-cy="queued-state"]')
      await said.waitFor()
      expect(await sending.innerText()).toBe('Sending…')

      access.publish({
        kind: 'event',
        message: {
          sessionId: NEW,
          ordinal: 0,
          at: 1_800_000_000_000,
          event: { type: 'user_turn', text: WORDS },
        },
      })
      await sending.waitFor({ state: 'detached' })
      expect(await said.count()).toBe(1)

      await phone.getByRole('button', { name: /Back/ }).click()
      await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
      await phone.getByRole('button', { name: 'New', exact: true }).click()
      expect(await page.locator('textarea').inputValue()).toBe('')
      await page.locator('textarea').fill('And the pots.')
      await expect.poll(() => page.locator('[data-cy="send-prompt"]').isEnabled()).toBe(true)
      await onItsWay.continue()
    })
  },
  30_000,
)

withBrowser.each(['the list', 'the New page once more'] as const)(
  'somebody who went to %s while a conversation starts stays there',
  async (where) => {
    const send = vi.fn(async () => {})
    const usual = aStart().providerLaunchChoices()
    const providerLaunchChoices = () => ({
      ...usual,
      list: {
        ...usual.list,
        models: [{ id: 'other-model', label: 'other-model', efforts: [], addedBy: 'the-provider' }],
      },
    })
    await withAPhone({ ...aStart(), providerLaunchChoices, send }, async (phone) => {
      await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
      await phone.getByRole('button', { name: 'New', exact: true }).click()
      const page = phone.locator('[data-screen="new"]')
      const face = page.locator('[data-cy="model-picker-face"]')
      await page.locator('textarea').fill(WORDS)
      const held = holdTheNext(phone, 'createSession')
      await page.locator('[data-cy="send-prompt"]').click()
      const onItsWay = await held
      await phone.getByRole('button', { name: /Back/ }).click()
      if (where === 'the New page once more') {
        await phone.getByRole('button', { name: 'New', exact: true }).click()
        await face.click()
        await phone.locator('[data-model="other-model"] input').click()
        await phone.locator('[data-cy="model-picker-take"]').click()
        expect(await face.innerText()).toContain('other-model')
      }

      await onItsWay.continue()
      await expect.poll(() => send.mock.calls.length).toBe(1)
      const stays = where === 'the list' ? 'conversations' : 'new'
      expect(await phone.locator(`[data-screen="${stays}"]`).isVisible()).toBe(true)
      expect(await phone.locator('[data-screen="conversation"]').isVisible()).toBe(false)
      if (where === 'the New page once more')
        expect(await face.innerText()).toContain('other-model')
    })
  },
  30_000,
)

const SINCE = 'And the pots.'
withBrowser.each([
  ['arrived', 'nothing typed since', '', 0],
  ['arrived', 'more words typed since', SINCE, 0],
  ['was lost', 'more words typed since', `${WORDS}\n\n${SINCE}`, 1],
  ['arrived', 'a second message lost too', SINCE, 1],
  ['was lost', 'a second message that arrived', WORDS, 1],
] as const)(
  'loaded again after a first message that %s, with %s, the box holds what did not go',
  async (first, then, left, notSent) => {
    const arrived: string[] = []
    const take = vi.fn(async (_id: string, text: string) => void arrived.push(text))
    const opened = handover([])
    const base = oneConversationHost(opened, 'fictional-first-message')
    const row = { ...listed(opened, opened.cwd), sessionId: NEW }
    const listConversations = () => ({ ...base.listConversations(), resumable: [row] })
    const told = { ...aStart(), send: take, queueMessage: take, listConversations }
    await withAPhone(told, async (phone) => {
      const conversations = phone.getByRole('button', { name: 'Conversations', exact: true })
      const start = phone.getByRole('button', { name: 'New', exact: true })
      const page = phone.locator('[data-screen="new"]')
      const onTheirWay: Route[] = []
      await phone.route('**/api/command', (route) => {
        const { text } = route.request().postDataJSON()
        if (text === undefined) return route.continue()
        onTheirWay.push(route)
      })
      await conversations.click()
      await start.click()
      await page.locator('textarea').fill(WORDS)
      await page.locator('[data-cy="send-prompt"]').click()
      await expect.poll(() => onTheirWay.length).toBe(1)
      if (first === 'arrived') await onTheirWay[0]!.fetch()
      if (then !== 'nothing typed since') await phone.locator(BOX).fill(SINCE)
      if (then.startsWith('a second')) {
        await phone.locator('[data-screen="conversation"] [data-cy="send-prompt"]').click()
        await expect.poll(() => onTheirWay.length).toBe(2)
        if (then.endsWith('arrived')) await onTheirWay[1]!.fetch()
      }
      const before = [...arrived]
      await phone.reload()
      await phone.getByTitle('· Connected').waitFor({ state: 'attached' })

      await conversations.click()
      await start.click()
      expect(await page.locator('textarea').inputValue()).toBe('')
      await page.locator('.header-back').click()
      await phone.locator(`[data-cy="open-session-${NEW}"]`).click()
      await expect.poll(() => phone.locator(BOX).inputValue()).toBe(left)
      await expect.poll(() => phone.getByText(NOT_SENT, { exact: true }).count()).toBe(notSent)
      expect(arrived).toEqual(before)
    })
  },
  30_000,
)

withBrowser.each([
  ['Water the beds.', 'cancel-queued', 'cancelQueuedMessage', 'Not cancelled. Try again.'],
  ['stop', 'stop-queued', 'takeBackAndStop', 'Not stopped. Try again.'],
] as const)(
  'a waiting message that says "%s" is taken back once with %s, and says so only when it was not',
  async (text, button, asked, words) => {
    const turn = [
      { type: 'user_turn', text: 'Plan the garden.' },
      { type: 'status', state: 'working' },
    ]
    const waiting = { type: 'message_queued', messageId: 'msg_fictional', kind: 'work', text }
    const opened = (events: readonly object[]) =>
      handover(
        events.map((event, index) => ({ ordinal: index + 1, at: 1, event })) as Parameters<
          typeof handover
        >[0],
      )
    let still = true
    const takeBack = vi.fn<(...asked: unknown[]) => Promise<void>>(async () => {
      still = false
    })
    const look = () => opened(still ? [...turn, waiting] : turn)
    await withAPhone({ look, [asked]: takeBack }, async (phone, access) => {
      await phone.getByRole('button', { name: 'Conversations', exact: true }).click()
      await phone.locator(`[data-cy="open-session-${SESSION}"]`).click()
      const press = phone.locator(`[data-cy="${button}"]`)
      const said = phone.getByText(words, { exact: true })
      const lost = holdTheNext(phone, asked)
      await press.click()
      await lost
      await linkAgain(phone, access)
      await said.waitFor()
      expect(await phone.getByText(NOT_SENT, { exact: true }).count()).toBe(0)
      expect(takeBack).not.toHaveBeenCalled()

      // Pressed again, twice: it arrives this time, and only its answer is lost.
      const arrived = holdTheNext(phone, asked)
      await press.dblclick()
      const route = await arrived
      await route.fetch()
      await linkAgain(phone, access)
      await route.abort()
      await press.waitFor({ state: 'detached' })
      expect(await said.count()).toBe(0)
      expect(await phone.locator('[data-cy="session-error"]').count()).toBe(0)
      expect(takeBack).toHaveBeenCalledTimes(1)
      expect(takeBack.mock.calls[0]?.slice(0, 2)).toEqual([SESSION, 'msg_fictional'])
    })
  },
  30_000,
)
