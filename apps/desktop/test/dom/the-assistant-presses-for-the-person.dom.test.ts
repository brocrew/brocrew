import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { forgetScheduledWork } from '../../src/renderer/src/composables/useScheduledWork'
import type { AskedOfWindow, AsksWindow } from '../../src/shared/asked-of-window'
import type { ScheduledWorkRow } from '../../src/shared/scheduled-work-contract'
import { dueReminderId } from '../../src/shared/scheduled-work-words'
import { mount, windowCleanup, type Mounted } from './harness'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const FIRST = Date.UTC(2026, 10, 19, 6, 0)
const SECOND = Date.UTC(2026, 10, 20, 6, 0)
const PLANTS: ScheduledWorkRow = {
  id: 'sched_plants',
  kind: 'reminder',
  from: { conversation: 'sess_ada', title: 'Ada', named: 'W2.1 · Balcony' },
  to: { kind: 'person' },
  title: 'Water the plants',
  text: 'Water the plants on the balcony.',
  nextDueAt: Date.UTC(2026, 10, 21, 6, 0),
  dailyAt: '06:00',
  everyHours: null,
  held: null,
  lastDelivery: null,
  reminderOccurrences: [FIRST, SECOND].map((dueAt) => ({
    dueAt,
    deliveredAt: dueAt,
    needsToast: false,
  })),
}

let ask: AsksWindow | undefined
const cancelScheduledWork = vi.fn()
const dismissScheduledReminder = vi.fn()
beforeEach(() => {
  installRuntimeScreenFixture()
  for (const door of [cancelScheduledWork, dismissScheduledReminder])
    door.mockReset().mockResolvedValue(true)
  Object.assign(window.api.runtime, {
    readScheduledWork: async () => [PLANTS],
    cancelScheduledWork,
    dismissScheduledReminder,
  })
  window.api = {
    ...window.api,
    onAskedOfWindow: (listener) => {
      ask = listener
      return () => (ask = undefined)
    },
  }
})
const cleanUp = windowCleanup()
afterEach(async () => {
  forgetScheduledWork()
  disposeRuntimeScreenFixture()
  await cleanUp()
})

async function screen(): Promise<Mounted> {
  await page.viewport(1200, 800)
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => ask).toBeDefined()
  await settle()
  return m
}

const press = (kind: 'cancel-scheduled' | 'dismiss-reminder', target: string, words = '') =>
  ask!({ kind, target, words } satisfies AskedOfWindow)

it('cancels what is scheduled as the button does, with the person’s reason or none', async () => {
  await screen()
  const cancelled = {
    done: true,
    says: 'Cancelled: Water the plants. What came due before stays until it is dismissed.',
  }
  await expect(press('cancel-scheduled', PLANTS.id)).resolves.toEqual(cancelled)
  await expect(press('cancel-scheduled', PLANTS.id, 'it rained')).resolves.toEqual(cancelled)
  expect(cancelScheduledWork.mock.calls).toEqual([
    [{ id: PLANTS.id }],
    [{ id: PLANTS.id, reason: 'it rained' }],
  ])
  expect(dismissScheduledReminder).not.toHaveBeenCalled()
})

it('dismisses one due time only', async () => {
  await screen()
  await expect(press('dismiss-reminder', dueReminderId(PLANTS.id, FIRST))).resolves.toEqual({
    done: true,
    says: 'Dismissed: Water the plants.',
  })
  expect(dismissScheduledReminder.mock.calls).toEqual([[{ id: PLANTS.id, dueAt: FIRST }]])

  await expect(press('dismiss-reminder', PLANTS.id)).resolves.toMatchObject({ done: false })
  await expect(press('cancel-scheduled', dueReminderId(PLANTS.id, SECOND))).resolves.toMatchObject({
    done: false,
  })
  expect(dismissScheduledReminder).toHaveBeenCalledOnce()
  expect(cancelScheduledWork).not.toHaveBeenCalled()
})

it.each([
  ['it is gone', () => Promise.resolve(false)],
  ['it fails', () => Promise.reject(new Error('a fictional fault'))],
])('says that nothing was done when %s', async (_why, answers) => {
  await screen()
  cancelScheduledWork.mockImplementation(answers)
  dismissScheduledReminder.mockImplementation(answers)
  await expect(press('cancel-scheduled', 'sched_gone')).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('Nothing was cancelled'),
  })
  await expect(
    press('dismiss-reminder', dueReminderId('sched_gone', FIRST)),
  ).resolves.toMatchObject({
    done: false,
    says: expect.stringContaining('Nothing was dismissed'),
  })
})
