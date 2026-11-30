import { afterEach, beforeEach, expect, it } from 'vitest'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import type { ProviderQuestionOverrides } from '../helpers/queue-fixtures'
import { clockTime } from '../../src/shared/clock'
import { fullTime } from '../../src/renderer/src/lib/clock'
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

// A to-do card says when it was asked as a question card does. Fictional conversations and asks.
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const TO_DO = 'Check the fictional report.'
const FOUR_MINUTES = 4 * 60_000

function asked(requestId: string, over: ProviderQuestionOverrides) {
  return routedProviderQuestion(
    askedOfAPerson({ requestId, askedBy: 'sess_source', at: Date.now() - FOUR_MINUTES }),
    () => 'Ada',
    undefined,
    { raisedBy: 'this-app', ...over },
  )
}

const timeOn = (card: Element) => {
  const time = card.querySelector('.time')
  return { says: time?.textContent?.trim(), title: time?.getAttribute('title') }
}

it('on Waiting on you, a to-do card shows its age in the question card’s words', async () => {
  const question = asked('req_question', {})
  const todo = asked('req_todo', { action: { text: TO_DO, files: [] } })
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [question, todo] })
  const view = mount(RuntimeScreen, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all('waiting-badge').length).toBe(1)
  view.q('rail-waiting').click()
  await expect.poll(() => view.all('waiting-pill-todo').length).toBe(1)
  view.q('waiting-pill-questions').click()
  await expect.poll(() => view.all('question-card').length).toBe(1)
  const onTheQuestion = timeOn(view.q('question-card'))
  expect(onTheQuestion.says).toBe('4m ago')

  view.q('waiting-pill-todo').click()
  await expect.poll(() => view.all('waiting-todo-req_todo').length).toBe(1)
  expect(timeOn(view.q('waiting-todo-req_todo'))).toEqual(onTheQuestion)
})

const WHEN = new Date(2026, 4, 4, 9, 30).getTime()

const HANDED_THE_TO_DO_TOOL = {
  ...HANDED_THE_ASK_TOOL,
  declared: {
    ...HANDED_THE_ASK_TOOL.declared,
    tools: [{ name: 'request_action', description: '', parameters: [] }],
  },
}

it('in the asker’s conversation, a to-do card shows the time a question card shows there', async () => {
  const asker = openableRow('/work/notes', 2)
  window.api.runtime.listResumable = async () => [asker]
  const events = [
    HANDED_THE_TO_DO_TOOL,
    { type: 'user_turn', text: 'ask the person' },
    {
      type: 'tool_call',
      id: 'c1',
      name: 'mcp__brobot__request_action',
      summary: JSON.stringify({ action: TO_DO }),
    },
    {
      type: 'question_asked',
      requestId: 'req_todo',
      prompt: TO_DO,
      questions: [],
      action: { files: [] },
    },
    { type: 'request_routed', requestId: 'req_todo', to: 'a-person' },
    { type: 'tool_result', id: 'c1', summary: 'Your to-do is recorded.', ok: true },
  ]
  const look = runtime.look.getMockImplementation()!
  runtime.look.mockImplementation(async (input) => {
    const handed = await look(input)
    if (input.sessionId !== asker.sessionId) return handed
    const entries = events.map((event, ordinal) => ({ ordinal, at: WHEN, event: event as never }))
    return { ...handed, history: { entries, from: 0, hasOlder: false, turnAligned: true } }
  })
  const view = mount(RuntimeScreen, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all(`open-session-${asker.sessionId}`).length).toBe(1)
  view.q(`open-session-${asker.sessionId}`).click()
  await expect.poll(() => view.all('inline-todo-req_todo').length, { timeout: 5_000 }).toBe(1)
  expect(timeOn(view.q('inline-todo-req_todo'))).toEqual({
    says: clockTime(WHEN),
    title: fullTime(WHEN),
  })
})
