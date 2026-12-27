import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, provide } from 'vue'
import SessionDrawer from '../../src/renderer/src/components/SessionDrawer.vue'
import TaskTree from '../../src/renderer/src/components/TaskTree.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import type { WorkUnder } from '../../src/shared/work-under'
import { drawerProps, META, mount, unmountAll } from './harness'

/** Work given a moment ago says the same age under Work and in Tasks, and both move on. */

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

it('moves under Work and in Tasks alike, and stops with the lists', async () => {
  const workUnder = async (): Promise<WorkUnder> =>
    ({
      rows: [{ ...row, definitionOfDone: null, under: 0 }],
      next: null,
      open: 1,
      ended: 0,
      unread: 0,
      root: { piece: 'W1', label: 'W1', title: null },
    }) as WorkUnder
  const Both = defineComponent({
    setup() {
      provide(CLIENT_PROVIDERS, { sessions: { workUnder } } as never)
      return () => [
        h(
          'div',
          { 'data-cy': 'under-work' },
          h(SessionDrawer as never, {
            ...drawerProps({
              tab: 'work',
              fit: 'docked',
              work: {
                conversation: META.sessionId,
                walk: {
                  rows: [row],
                  walk: 'every-conversation-this-one-gave-work-to',
                  ledgers: 1,
                  rowsUnread: 0,
                },
                answered: true,
                at: NOW,
              },
            }),
          }),
        ),
        h(
          'div',
          { 'data-cy': 'in-tasks' },
          h(TaskTree, {
            conversation: META.sessionId,
            title: 'Open day',
            profile: null,
            identities: null,
            active: true,
            revision: 0,
          }),
        ),
      ]
    },
  })
  const m = mount(Both, {}, { width: 900, height: 700 })
  const ages = () =>
    ['under-work', 'in-tasks'].map(
      (list) => m.q(list).querySelector('[data-cy="work-row-given"]')?.textContent,
    )
  await expect.poll(ages).toEqual(['22s ago', '22s ago'])
  vi.advanceTimersByTime(20_000)
  await nextTick()
  expect(ages()).toEqual(['42s ago', '42s ago'])
  vi.advanceTimersByTime(40_000)
  await nextTick()
  expect(ages()).toEqual(['1m ago', '1m ago'])
  unmountAll()
  expect(vi.getTimerCount()).toBe(0)
})
