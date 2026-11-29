import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import type { ProviderQuestionOverrides } from '../helpers/queue-fixtures'
import { A_COMMAND_IS_WAITED_ON_MS } from '../../src/renderer/src/lib/session-store-wire'
import { HANDED_THE_ASK_TOOL } from './a-transcript-question-with-markdown'
import { mount } from './harness'
import { openableRow } from './ordinary-rail-rows.fixture'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  walk,
} from './runtime-screen-fixture'
import { standInForMainsCount } from './mains-waiting-count'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

// What a person has typed on a question or to-do card is still on it when they come back to it.
// Fictional conversations and questions.
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const WORDS = 'Which fictional colour?'

/** Waiting on you, on the given tab, with one thing an agent asked the person. */
async function waitingOnYou(tab: 'questions' | 'todo', over: ProviderQuestionOverrides) {
  const request = routedProviderQuestion(
    askedOfAPerson({ requestId: 'req_fictional', askedBy: 'sess_source' }),
    () => 'Ada',
    undefined,
    { raisedBy: 'this-app', ...over },
  )
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [request] })
  standInForMainsCount(1)
  const view = mount(RuntimeScreen, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all('waiting-badge').length).toBe(1)
  const box = (cy: string) => view.all(cy)[0] as HTMLTextAreaElement | undefined
  const open = async () => {
    view.q('rail-waiting').click()
    await expect.poll(() => view.all('waiting-pill-todo').length).toBe(1)
    view.q(`waiting-pill-${tab}`).click()
  }
  const leaveAndComeBack = async () => {
    view.q('rail-team').click()
    await expect.poll(() => view.all('team-workspace').length).toBe(1)
    await open()
  }
  await open()
  return { view, box, leaveAndComeBack }
}

function type(box: HTMLTextAreaElement, text: string) {
  box.value = text
  box.dispatchEvent(new Event('input', { bubbles: true }))
}

it('an answer half typed on Waiting on you is there after going elsewhere', async () => {
  const { box, leaveAndComeBack } = await waitingOnYou('questions', {
    asked: {
      prompt: WORDS,
      context: null,
      passedUp: false,
      parts: [{ id: 'answer', prompt: WORDS, options: [] }],
    },
  })
  await expect.poll(() => box('question-box')?.value).toBe('')
  type(box('question-box')!, 'Half of a long answer')
  await leaveAndComeBack()
  await expect.poll(() => box('question-box')?.value).toBe('Half of a long answer')
})

it('a note half typed on a to-do is there after going elsewhere', async () => {
  const { view, box, leaveAndComeBack } = await waitingOnYou('todo', {
    action: { text: 'Check the fictional report.', files: [] },
  })
  await expect.poll(() => view.all('waiting-todo-done-req_fictional').length).toBe(1)
  const addNote = [...view.host.querySelectorAll('button')].find(
    (one) => one.textContent?.trim() === 'Add a note',
  )!
  addNote.click()
  await expect.poll(() => box('waiting-todo-note-req_fictional')?.value).toBe('')
  type(box('waiting-todo-note-req_fictional')!, 'Half of a long note')
  await leaveAndComeBack()
  await expect.poll(() => box('waiting-todo-note-req_fictional')?.value).toBe('Half of a long note')
})

/** The asker's conversation, which nothing runs, holding its open question, and another beside it. */
function theAskerAndAnother() {
  const asker = openableRow('/work/notes', 2)
  const other = {
    ...openableRow('/work/other', 1),
    sessionId: 'sess_other',
    ref: { provider: 'claude' as const, sessionId: 'thread-2', cwd: '/work/other', rotation: 0 },
  }
  window.api.runtime.listResumable = async () => [asker, other]
  const events = [
    HANDED_THE_ASK_TOOL,
    { type: 'user_turn', text: 'ask the person' },
    {
      type: 'tool_call',
      id: 'c1',
      name: 'mcp__brobot__ask_question',
      summary: JSON.stringify({ who_answers: 'a-person' }),
    },
    {
      type: 'question_asked',
      requestId: 'req_fictional',
      prompt: WORDS,
      questions: [{ id: 'answer', prompt: WORDS, options: [] }],
    },
    { type: 'request_routed', requestId: 'req_fictional', to: 'a-person' },
    { type: 'tool_result', id: 'c1', summary: 'Your question is recorded.', ok: true },
  ]
  /** Rows the host has written since: a later read of the page holds them too. */
  const since: object[] = []
  const look = runtime.look.getMockImplementation()!
  runtime.look.mockImplementation(async (input) => {
    const handed = await look(input)
    if (input.sessionId !== asker.sessionId) return handed
    const entries = [...events, ...since].map((event, ordinal) => ({
      ordinal,
      at: 1,
      event: event as never,
    }))
    return { ...handed, history: { entries, from: 0, hasOlder: false, turnAligned: true } }
  })
  return { asker, other, since }
}

/** …open on the asker's question card. */
async function onTheAskersPage() {
  const { asker, other, since } = theAskerAndAnother()
  const view = mount(RuntimeScreen, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all(`open-session-${asker.sessionId}`).length).toBe(1)
  const box = () => view.all('question-box')[0] as HTMLTextAreaElement | undefined
  view.q(`open-session-${asker.sessionId}`).click()
  await expect.poll(() => box()?.value, { timeout: 5_000 }).toBe('')
  const goElsewhereAndBack = async () => {
    view.q(`open-session-${other.sessionId}`).click()
    await expect.poll(() => view.all('question-box').length, { timeout: 5_000 }).toBe(0)
    view.q(`open-session-${asker.sessionId}`).click()
    await expect.poll(() => view.all('question-box').length, { timeout: 5_000 }).toBe(1)
  }
  return { view, box, goElsewhereAndBack, since }
}

it("an answer half typed in the asker's conversation is there after opening another", async () => {
  const { box, goElsewhereAndBack } = await onTheAskersPage()
  type(box()!, 'Half of a long answer')
  await goElsewhereAndBack()
  expect(box()!.value).toBe('Half of a long answer')
})

it('an answer still on its way is still on its way after going elsewhere, until it is refused', async () => {
  let refuse!: () => void
  const asked = vi.fn(
    () =>
      new Promise((done) => {
        refuse = () =>
          done({ outcome: 'refused', reason: 'The fictional host said no.', stillOpen: true })
      }),
  )
  Object.assign(window.api.runtime, { respondUserInput: asked })
  const { view, box, goElsewhereAndBack } = await onTheAskersPage()
  const send = () => view.q('question-send') as HTMLButtonElement
  const state = () => view.q('question-card').getAttribute('data-state')
  type(box()!, 'My long answer')
  await expect.poll(() => send().disabled).toBe(false)
  send().click()
  await expect.poll(state).toBe('sending')
  await goElsewhereAndBack()
  expect(state()).toBe('sending')
  expect(send().disabled).toBe(true)
  expect(asked.mock.calls.length).toBe(1)
  // One fact over: refused, the card is open again with the words, to send when the person likes.
  refuse()
  await expect.poll(state).toBe('open')
  expect(send().disabled).toBe(false)
  expect(box()!.value).toBe('My long answer')
})

/** Sends an answer from the asker's page, whose reply the test holds back. */
async function sendingFromTheAskersPage() {
  const asked = vi.fn(() => new Promise<never>(() => {}))
  Object.assign(window.api.runtime, { respondUserInput: asked })
  const page = await onTheAskersPage()
  const send = () => page.view.q('question-send') as HTMLButtonElement
  const state = () => page.view.q('question-card').getAttribute('data-state')
  type(page.box()!, 'My long answer')
  await expect.poll(() => send().disabled).toBe(false)
  return { ...page, asked, send, state }
}

it('an answer is still on its way after the wait for its reply has run out', async () => {
  const { view, send, state, asked, goElsewhereAndBack } = await sendingFromTheAskersPage()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    send().click()
    await vi.advanceTimersByTimeAsync(A_COMMAND_IS_WAITED_ON_MS + 1)
  } finally {
    vi.useRealTimers()
  }
  expect(state()).toBe('sending')
  await goElsewhereAndBack()
  expect(state()).toBe('sending')
  expect(view.q('question-send')).toHaveProperty('disabled', true)
  expect(asked.mock.calls.length).toBe(1)
})

it('a page that already holds the answer is drawn answered, whatever is still out', async () => {
  const { send, state, since, view } = await sendingFromTheAskersPage()
  send().click()
  await expect.poll(state).toBe('sending')
  since.push({ type: 'user_decision', requestId: 'req_fictional', outcome: 'answered' })
  view.q('open-session-sess_other').click()
  await expect.poll(() => view.all('question-box').length, { timeout: 5_000 }).toBe(0)
  view.q('open-session-sess_openable').click()
  await expect.poll(() => view.all('outgoing').length, { timeout: 5_000 }).toBe(1)
  // Nothing on it is still waiting to be sent.
  expect(view.all('question-send')).toHaveLength(0)
  expect(view.all('question-box')).toHaveLength(0)
})

/** Waiting on you, where the person has typed an answer to the asker's question and pressed Send. */
async function answeringFromWaitingOnYou() {
  const { asker } = theAskerAndAnother()
  const request = routedProviderQuestion(
    askedOfAPerson({ requestId: 'req_fictional', askedBy: asker.sessionId }),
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
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [request] })
  standInForMainsCount(1)
  const view = mount(RuntimeScreen, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all('waiting-badge').length).toBe(1)
  view.q('rail-waiting').click()
  const box = () => view.all('question-box')[0] as HTMLTextAreaElement | undefined
  const send = () => view.q('question-send') as HTMLButtonElement
  const state = () => view.all('question-card')[0]?.getAttribute('data-state')
  await expect.poll(() => box()?.value).toBe('')
  type(box()!, 'My long answer')
  await expect.poll(() => send().disabled).toBe(false)
  send().click()
  const openTheAsker = async () => {
    await expect.poll(() => view.all(`open-session-${asker.sessionId}`).length).toBe(1)
    view.q(`open-session-${asker.sessionId}`).click()
    await expect.poll(() => view.all('outgoing').length, { timeout: 5_000 }).toBe(1)
  }
  return { view, openTheAsker, box, send, state }
}

it.each([
  { how: 'is refused with the question still open', fails: false },
  { how: 'never reaches the host', fails: true },
])(
  "an answer sent from Waiting on you frees the card on the asker's page when it $how",
  async ({ fails }) => {
    let reply!: () => void
    const asked = vi.fn(
      () =>
        new Promise((done, failed) => {
          reply = () =>
            fails
              ? failed(new Error('The fictional bridge went away.'))
              : done({ outcome: 'refused', reason: 'The fictional host said no.', stillOpen: true })
        }),
    )
    Object.assign(window.api.runtime, { respondUserInput: asked })
    const { view, openTheAsker, box, send, state } = await answeringFromWaitingOnYou()
    await expect.poll(() => asked.mock.calls.length).toBe(1)
    await openTheAsker()
    await expect.poll(state).toBe('sending')
    reply()
    await expect.poll(state).toBe('open')
    expect(send().disabled).toBe(false)
    expect(box()!.value).toBe('My long answer')
    // The card says why in this answer's own words.
    expect(view.q('outgoing').textContent).toContain(
      fails ? 'The fictional bridge went away.' : 'The fictional host said no.',
    )
    expect(asked.mock.calls.length).toBe(1)
  },
)

it.each([
  { what: 'an error', thrown: new Error('The fictional bridge could not be called.') },
  { what: 'a value with no words', thrown: Object.create(null) as unknown },
])('an answer that fails with $what as it is sent is not still on its way', async ({ thrown }) => {
  const asked = vi.fn(() => {
    throw thrown
  })
  Object.assign(window.api.runtime, { respondUserInput: asked })
  const { openTheAsker, box, send, state } = await answeringFromWaitingOnYou()
  await expect.poll(() => asked.mock.calls.length).toBe(1)
  await openTheAsker()
  await expect.poll(state).toBe('open')
  expect(send().disabled).toBe(false)
  expect(box()!.value).toBe('My long answer')
})
