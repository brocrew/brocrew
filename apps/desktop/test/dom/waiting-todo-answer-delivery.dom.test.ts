import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import RuntimeScreen from '../../src/renderer/src/components/RuntimeScreen.vue'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import { mount } from './harness'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  walk,
} from './runtime-screen-fixture'
import { standInForMainsCount } from './mains-waiting-count'

const request = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_sample', askedBy: 'sess_sample' }),
  () => 'Ada',
  undefined,
  { raisedBy: 'this-app', action: { text: 'Check the sample report.', files: [] } },
)

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it.each([
  { name: 'the asker receives it', ack: { outcome: 'taken' as const }, says: 'Done. Ada is told.' },
  {
    name: 'the answer is kept for the next start',
    ack: {
      outcome: 'taken' as const,
      reason: 'Ada gets it on its next start.',
    },
    says: 'Ada gets it on its next start.',
  },
])('tells the person what happened to a to-do answer when $name', async ({ ack, says }) => {
  runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [request] })
  const answer = vi.fn<RuntimeBridge['answerAction']>(async () => {
    runtime.questionsForAPerson.mockResolvedValue(walk())
    return ack
  })
  Object.assign(window.api.runtime, { answerAction: answer })
  standInForMainsCount(1)
  const view = mount(RuntimeScreen, {})
  await expect.poll(() => view.all('waiting-badge').length).toBe(1)
  view.q('rail-waiting').click()
  await expect.poll(() => view.all('waiting-pill-todo').length).toBe(1)
  view.q('waiting-pill-todo').click()
  await expect.poll(() => view.all('waiting-todo-done-req_sample').length).toBe(1)

  view.q('waiting-todo-done-req_sample').click()

  await expect.poll(() => view.all('waiting-clear-answered').length).toBe(1)
  expect(answer).toHaveBeenCalledOnce()
  expect(view.q('waiting-todo-said-req_sample').textContent).toContain(says)
})
