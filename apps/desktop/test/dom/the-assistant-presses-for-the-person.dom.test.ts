import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { forgetScheduledWork } from '../../src/renderer/src/composables/useScheduledWork'
import type { AskedOfWindow, AsksWindow, PRESSES } from '../../src/shared/asked-of-window'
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
const archiveConversation = vi.fn()
const restoreConversation = vi.fn()
const setStarredConversation = vi.fn()
beforeEach(() => {
  installRuntimeScreenFixture()
  for (const door of [cancelScheduledWork, dismissScheduledReminder])
    door.mockReset().mockResolvedValue(true)
  for (const door of [archiveConversation, restoreConversation, setStarredConversation])
    door.mockReset()
  Object.assign(window.api.runtime, {
    readScheduledWork: async () => [PLANTS],
    cancelScheduledWork,
    dismissScheduledReminder,
    archiveConversation,
    restoreConversation,
    setStarredConversation,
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

const press = (kind: (typeof PRESSES)[number], target: string, words = '') =>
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

const HARBOUR = 'fictional-harbour'
const harbour = () =>
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'conversation',
    title: 'Harbour log',
    status: 'Idle',
    opens: { sessionId: HARBOUR },
  })
const itsBox = (m: Mounted) =>
  m.q('composer-band').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!

it('archives a conversation with its helpers, keeps its unsent words, and brings it back', async () => {
  const m = await screen()
  harbour()
  await ask!({ kind: 'conversation', target: HARBOUR })
  await userEvent.fill(itsBox(m), 'half a thought')
  archiveConversation.mockResolvedValue({ done: true, conversations: [HARBOUR, 'one', 'two'] })
  await expect(press('archive', 'W3')).resolves.toEqual({
    done: true,
    says: 'Archived: Harbour log, with 2 helpers below it.',
  })
  expect(archiveConversation.mock.calls).toEqual([[{ sessionId: HARBOUR }]])
  await expect.poll(() => m.all('session-drawer').length, { message: 'its view closed' }).toBe(0)

  restoreConversation.mockResolvedValue({ done: true, conversations: [HARBOUR] })
  await expect(press('restore', 'W3')).resolves.toEqual({
    done: true,
    says: 'Brought back: Harbour log.',
  })
  expect(restoreConversation.mock.calls).toEqual([[{ sessionId: HARBOUR }]])
  await ask!({ kind: 'conversation', target: HARBOUR })
  await expect.poll(() => itsBox(m)?.value).toBe('half a thought')
})

it('says why a conversation was not archived or brought back, and leaves its view', async () => {
  const m = await screen()
  harbour()
  await ask!({ kind: 'conversation', target: HARBOUR })
  const refusal = 'a fictional reason'
  archiveConversation.mockResolvedValue({ done: false, refusal })
  restoreConversation.mockRejectedValue(new Error(refusal))
  for (const kind of ['archive', 'restore'] as const)
    await expect(press(kind, 'W3')).resolves.toEqual({ done: false, says: refusal })
  expect(m.all('session-drawer')).toHaveLength(1)

  const gone = { kind: 'piece', title: null, status: null, opens: null, state: 'none' } as const
  runtime.resolveLink.mockResolvedValue(gone)
  archiveConversation.mockClear()
  await expect(press('archive', 'W99')).resolves.toEqual({
    done: false,
    says: 'Nothing is called W99.',
  })
  expect(archiveConversation).not.toHaveBeenCalled()
})

it('stars a conversation, and does not call a refused star done', async () => {
  await screen()
  harbour()
  await expect(press('star', 'W3')).resolves.toEqual({ done: true, says: 'Starred: Harbour log.' })
  await expect(press('unstar', 'W3')).resolves.toMatchObject({ done: true })
  expect(setStarredConversation.mock.calls).toEqual([
    [{ target: { recordId: HARBOUR }, starred: true }],
    [{ target: { recordId: HARBOUR }, starred: false }],
  ])
  setStarredConversation.mockRejectedValue(new Error('a fictional fault'))
  await expect(press('star', 'W3')).resolves.toEqual({
    done: false,
    says: 'The star of Harbour log was not changed.',
  })
})
