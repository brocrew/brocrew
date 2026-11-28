import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { combinedPersonsQueue } from '../helpers/combined-persons-queue'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import { mount } from './harness'
import {
  changed,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  walk,
} from './runtime-screen-fixture'
import { standInForMainsCount } from './mains-waiting-count'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const prompt = 'Which sample report should I use?'
const request = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_sample', askedBy: 'sess_sample' }),
  () => 'Ada',
  undefined,
  {
    raisedBy: 'this-app',
    asked: {
      prompt,
      context: null,
      passedUp: false,
      parts: [{ id: 'answer', prompt, options: [{ label: 'First' }, { label: 'Second' }] }],
    },
  },
)

beforeEach(() => {
  runtime.personsQueue.mockReset().mockImplementation(() => combinedPersonsQueue(runtime))
  installRuntimeScreenFixture()
})
afterEach(() => {
  disposeRuntimeScreenFixture()
  vi.useRealTimers()
})

it.each([false, true])(
  'shows the outcome after the read requested by the answer (another update: %s)',
  async (updated) => {
    vi.useFakeTimers({
      toFake: ['performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [request] })
    const answer = vi.fn<RuntimeBridge['respondUserInput']>(async () => {
      runtime.personsQueue.mockImplementationOnce(async () => {
        const reading = await combinedPersonsQueue(runtime)
        if (updated) changed({ what: 'persons' })
        return reading
      })
      return { outcome: 'refused', reason: 'The answer could not be recorded.', stillOpen: true }
    })
    Object.assign(window.api.runtime, { respondUserInput: answer })
    standInForMainsCount(1)
    const view = mount(RuntimeScreen, {})
    await expect.poll(() => view.all('waiting-badge').length).toBe(1)
    view.q('rail-waiting').click()
    await expect.poll(() => view.all('question-option').length).toBe(2)
    const readsBeforeAnswer = runtime.personsQueue.mock.calls.length
    view.all('question-option')[0]!.click()
    await vi.advanceTimersByTimeAsync(1)
    await nextTick()

    expect(answer).toHaveBeenCalledOnce()
    expect(runtime.personsQueue).toHaveBeenCalledTimes(readsBeforeAnswer + 1)
    expect(view.all('question-refused')[0]?.textContent ?? '').toContain(
      'The answer could not be recorded.',
    )
  },
)
