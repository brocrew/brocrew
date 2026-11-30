import { afterEach, beforeEach, expect, it } from 'vitest'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import type { ProviderQuestionOverrides } from '../helpers/queue-fixtures'
import { HANDED_THE_ASK_TOOL } from './a-transcript-question-with-markdown'
import { mount } from './harness'
import { openableRow } from './ordinary-rail-rows.fixture'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  walk,
} from './runtime-screen-fixture'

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

it("an answer half typed in the asker's conversation is there after opening another", async () => {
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
  const look = runtime.look.getMockImplementation()!
  runtime.look.mockImplementation(async (input) => {
    const handed = await look(input)
    if (input.sessionId !== asker.sessionId) return handed
    const entries = events.map((event, ordinal) => ({ ordinal, at: 1, event: event as never }))
    return { ...handed, history: { entries, from: 0, hasOlder: false, turnAligned: true } }
  })
  const view = mount(RuntimeScreen, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all(`open-session-${asker.sessionId}`).length).toBe(1)
  const box = () => view.all('question-box')[0] as HTMLTextAreaElement | undefined
  view.q(`open-session-${asker.sessionId}`).click()
  await expect.poll(() => box()?.value, { timeout: 5_000 }).toBe('')
  type(box()!, 'Half of a long answer')
  view.q(`open-session-${other.sessionId}`).click()
  await expect.poll(() => view.all('question-box').length, { timeout: 5_000 }).toBe(0)
  view.q(`open-session-${asker.sessionId}`).click()
  await expect.poll(() => view.all('question-box').length, { timeout: 5_000 }).toBe(1)
  expect(box()!.value).toBe('Half of a long answer')
})
