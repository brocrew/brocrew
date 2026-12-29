import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, provide } from 'vue'
import TaskTree from '../../src/renderer/src/components/TaskTree.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import type { WorkUnder } from '../../src/shared/work-under'
import { META, mount, unmountAll } from './harness'

/** Work given a moment ago says its age in Tasks, and the age moves on. */

const NOW = Date.UTC(2026, 11, 27, 18, 0, 5)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW })
})
afterEach(() => {
  unmountAll()
  vi.useRealTimers()
})

const row = {
  piece: 'work_one',
  label: 'W1.4',
  title: 'What to buy for the open day',
  state: 'working' as const,
  givenToProfile: 'worker',
  holder: 'sess_worker',
  givenAt: NOW - 22_000,
}

it('moves while the list is open, and stops with it', async () => {
  const workUnder = async (): Promise<WorkUnder> =>
    ({
      rows: [{ ...row, definitionOfDone: null, under: 0 }],
      next: null,
      open: 1,
      ended: 0,
      unread: 0,
      root: { piece: 'W1', label: 'W1', title: null },
    }) as WorkUnder
  const Tasks = defineComponent({
    setup() {
      provide(CLIENT_PROVIDERS, { sessions: { workUnder } } as never)
      return () =>
        h(TaskTree, {
          conversation: META.sessionId,
          title: 'Open day',
          profile: null,
          identities: null,
          active: true,
          revision: 0,
        })
    },
  })
  const m = mount(Tasks, {}, { width: 900, height: 700 })
  const age = () => m.host.querySelector('[data-cy="work-row-given"]')?.textContent
  await expect.poll(age).toBe('22s ago')
  vi.advanceTimersByTime(20_000)
  await nextTick()
  expect(age()).toBe('42s ago')
  vi.advanceTimersByTime(40_000)
  await nextTick()
  expect(age()).toBe('1m ago')
  unmountAll()
  expect(vi.getTimerCount()).toBe(0)
})
