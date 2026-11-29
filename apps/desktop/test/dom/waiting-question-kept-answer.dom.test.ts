import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { combinedPersonsQueue } from '../helpers/combined-persons-queue'
import { installAWaitingQuestion, sampleQuestion as request } from './a-waiting-question-fixture'
import { mount } from './harness'
import { disposeRuntimeScreenFixture, runtime, walk } from './runtime-screen-fixture'
import { standInForMainsCount } from './mains-waiting-count'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installAWaitingQuestion)
afterEach(disposeRuntimeScreenFixture)

it.each([false, true])(
  'an accepted question answer cannot be re-sent on a stale read (kept: %s)',
  async (kept) => {
    runtime.questionsForAPerson.mockResolvedValue({ ...walk(), rows: [request] })
    const answer = vi.fn<RuntimeBridge['respondUserInput']>(async () => {
      runtime.personsQueue.mockImplementation(() =>
        combinedPersonsQueue({ ...runtime, questionsForAPerson: async () => null }),
      )
      return {
        outcome: 'taken',
        ...(kept ? { reason: 'The answer is recorded and kept for Ada.' } : {}),
      }
    })
    Object.assign(window.api.runtime, { respondUserInput: answer })
    standInForMainsCount(1)
    const view = mount(RuntimeScreen, {})
    await expect.poll(() => view.all('waiting-badge').length).toBe(1)
    view.q('rail-waiting').click()
    await expect.poll(() => view.all('question-option').length).toBe(2)
    view.all('question-option')[0]!.click()

    await expect.poll(() => view.q('waiting-badge').textContent).toContain('*')
    await nextTick()
    expect(answer).toHaveBeenCalledOnce()
    const second = view.all('question-option')[1] as HTMLButtonElement
    expect(second.disabled).toBe(true)
  },
)
