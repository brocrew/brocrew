import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import { mount } from './harness'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  recordDraftSaves,
  runtime,
  walk,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

// A question withdrawn while the person is answering it. Fictional question.
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const WORDS = 'Which fictional colour?'
const TYPED = 'The darker fictional green, and keep'

const question = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_fictional', askedBy: 'sess_source', at: Date.now() - 240_000 }),
  () => 'Ada',
  undefined,
  {
    raisedBy: 'this-app',
    asked: {
      prompt: WORDS,
      context: null,
      passedUp: false,
      parts: [{ id: 'answer', prompt: WORDS, options: [] }],
    },
  },
)

/** Waiting on you with the one question open. */
async function waitingOnYou() {
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [question] })
  const saved = recordDraftSaves({ drafts: [] })
  const view = mount(RuntimeScreen, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all('waiting-badge').length).toBe(1)
  view.q('rail-waiting').click()
  const box = () => view.all('question-box')[0] as HTMLTextAreaElement | undefined
  await expect.poll(() => box()?.value).toBe('')
  const type = () => {
    box()!.value = TYPED
    box()!.dispatchEvent(new Event('input', { bubbles: true }))
  }
  /** The agent takes its question back, and the window reads the list again. */
  const withdraw = () => {
    runtime.questionsForAPerson.mockResolvedValue({
      ...walk(),
      rows: [],
      withdrawn: ['req_fictional'],
    })
    changed({ what: 'persons' })
  }
  const savedSlots = () => {
    saved.lastSave()
    return saved.onFile().map((draft) => draft.slot)
  }
  /** The slots a save told main no window may write again. */
  const closedSlots = () => saved.saves.flatMap((one) => one.retired ?? [])
  return { view, box, type, withdraw, savedSlots, closedSlots }
}

async function staysWithTheWordsUntilClosed({
  view,
  box,
  savedSlots,
  closedSlots,
}: Awaited<ReturnType<typeof waitingOnYou>>) {
  const card = () => view.q('question-card')
  await expect
    .poll(() => view.all('question-card')[0]?.getAttribute('data-state'), { timeout: 20_000 })
    .toBe('withdrawn')
  expect(view.q('question-state').textContent?.trim()).toBe('withdrawn')
  expect(card().querySelector('.time')?.textContent?.trim()).toBe('4m ago')
  expect(box()!.value).toBe(TYPED)
  expect(box()!.readOnly).toBe(true)
  // As in the approved picture: no line above the read-only words.
  expect(getComputedStyle(box()!.closest('.part')!).borderTopWidth).toBe('0px')
  expect(box()!.disabled).toBe(false)
  expect(view.all('question-send')).toHaveLength(0)
  expect(view.q('question-close').textContent?.trim()).toBe('Close')
  expect(card().textContent).toContain('Open the conversation')
  // It is not counted, and the list is not called empty while the card is on it.
  expect(view.all('waiting-badge')).toHaveLength(0)
  expect(view.host.textContent).toContain('Nothing needs you.')
  expect(view.all('waiting-list-none')).toHaveLength(0)
  // Going elsewhere and back leaves it there.
  view.q('rail-team').click()
  await expect.poll(() => view.all('team-workspace').length).toBe(1)
  view.q('rail-waiting').click()
  await expect.poll(() => view.all('question-close').length).toBe(1)
  expect(box()!.value).toBe(TYPED)

  view.q('question-close').click()
  await expect.poll(() => view.all('question-card').length).toBe(0)
  await expect.poll(() => view.all('waiting-list-none').length).toBe(1)
  expect(savedSlots()).not.toContain('card:answer:req_fictional')
  expect(closedSlots()).toContain('card:answer:req_fictional')
}

it('a question withdrawn while the person types stays, marked, with their words, until Close', async () => {
  const page = await waitingOnYou()
  page.type()
  page.withdraw()
  await staysWithTheWordsUntilClosed(page)
})

it('…and so does one withdrawn just as the person presses Send', async () => {
  let refuse!: () => void
  const sent = vi.fn(
    () =>
      new Promise((done) => {
        refuse = () =>
          done({ outcome: 'refused', reason: 'That question was withdrawn.', stillOpen: false })
      }),
  )
  Object.assign(window.api.runtime, { respondUserInput: sent })
  const page = await waitingOnYou()
  page.type()
  const send = page.view.q('question-send') as HTMLButtonElement
  await expect.poll(() => send.disabled).toBe(false)
  send.click()
  await expect.poll(() => sent.mock.calls.length).toBe(1)
  page.withdraw()
  refuse()
  await staysWithTheWordsUntilClosed(page)
  expect(sent.mock.calls.length).toBe(1)
})

it('…and so does one an incomplete read left out before saying it was withdrawn', async () => {
  const page = await waitingOnYou()
  page.type()
  // One conversation could not be read, so this look lists nothing and says so.
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [], rowsUnread: 1 })
  changed({ what: 'persons' })
  await expect.poll(() => page.view.all('question-card').length, { timeout: 20_000 }).toBe(0)
  page.withdraw()
  await staysWithTheWordsUntilClosed(page)
})

it('a question nobody had touched leaves the list when it is withdrawn', async () => {
  const { view, withdraw } = await waitingOnYou()
  withdraw()
  await expect.poll(() => view.all('question-card').length, { timeout: 20_000 }).toBe(0)
  expect(view.all('waiting-list-none')).toHaveLength(1)
})
