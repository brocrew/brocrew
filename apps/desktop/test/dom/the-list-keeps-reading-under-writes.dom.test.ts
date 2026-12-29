import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, type Ref } from 'vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import type { ListingAnswer, PublishedListing } from '../../src/shared/listing-published'
import type { RuntimeStatesMessage } from '../../src/shared/runtime-ipc'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'
import { appClosing } from '../../src/renderer/src/lib/app-closing'
import {
  useConversationListRecovery,
  useRecoveredConversationList,
} from '../../src/renderer/src/composables/useConversationListRecovery'
import { mount, unmountAll, type Mounted } from './harness'
import { memoryStorage } from './memory-storage'
import { unresumableRow } from './unresumable-row-fixture'

vi.mock('../../src/renderer/src/lib/app-closing', async () => {
  const { ref } = await import('vue')
  return { appClosing: ref(false) }
})

const epoch = { run: 'fictional-run', n: 0 }
const row = unresumableRow
const answer = (
  seq: number,
  readAsOf: number,
  ids: string[],
  refresh = false,
): PublishedListing => ({
  resumable: [],
  unresumable: ids.map(row),
  readAsOf,
  refresh,
  published: { epoch, seq, covers: { population: 'listing', complete: true } },
})
const tick = async () => {
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
}
const refresh = (rail: Mounted) => (rail.vm.refreshResumable as () => Promise<void>)()
const listed = (rail: Mounted, id: string) =>
  (rail.vm.listedOf as (id: string) => ListedConversation | null)(id)
const pending = () => {
  let resolve!: (value: ListingAnswer) => void
  const promise = new Promise<ListingAnswer>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const api = window as unknown as {
  api?: { runtime: { listConversations: () => Promise<ListingAnswer> } }
}
const previous = api.api
function rail(read: () => Promise<ListingAnswer>) {
  api.api = { runtime: { listConversations: read } }
  return mount(SideRail, {
    open: [],
    activeId: null,
    place: null,
    workspaceFolder: { path: '/fictional', name: 'Fictional' },
  })
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  // The rail reads its list with every full minute, so each test starts right after one.
  vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'))
  ;(appClosing as Ref<boolean>).value = false
})
/** Hides this window, or brings it back, as the browser says it. */
const sight = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}
afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  unmountAll()
  api.api = previous
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('shows a completed read despite newer asks and coalesces all asks into one refresh', async () => {
  const first = pending()
  const read = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(answer(2, 2, ['new']))
  const view = rail(read)
  // Asked while the first read runs: each settles after the one read owed to them all.
  const asks = Array.from({ length: 30 }, () => refresh(view))
  await tick()
  expect(read).toHaveBeenCalledOnce()
  first.resolve(answer(1, 1, ['first']))
  await tick()
  expect(listed(view, 'first')).not.toBeNull()
  await vi.advanceTimersByTimeAsync(1_000)
  await tick()
  expect(read).toHaveBeenCalledTimes(2)
  await Promise.all(asks)
  expect(listed(view, 'new')).not.toBeNull()
  expect(listed(view, 'first')).toBeNull()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(read).toHaveBeenCalledTimes(2)
})

it('drops older and equal reads but accepts a newer snapshot at the same publication floor', async () => {
  const read = vi.fn().mockResolvedValue(answer(4, 4, ['new']))
  const view = rail(read)
  await tick()
  read.mockResolvedValue(answer(4, 3, ['old']))
  await refresh(view)
  expect(listed(view, 'old')).toBeNull()
  read.mockResolvedValue(answer(4, 4, ['equal']))
  await refresh(view)
  expect(listed(view, 'equal')).toBeNull()
  read.mockResolvedValue(answer(4, 5, ['later'], true))
  await refresh(view)
  expect(listed(view, 'later')).not.toBeNull()
  read.mockResolvedValue(answer(4, 6, ['quiet']))
  await vi.advanceTimersByTimeAsync(1_000)
  await tick()
  expect(listed(view, 'quiet')).not.toBeNull()
})

it('retains later pushes and incomplete membership while retrying beyond two seconds', async () => {
  const read = vi.fn().mockResolvedValue(answer(1, 1, ['kept', 'active']))
  const view = rail(read)
  await tick()
  ;(view.vm.hearStates as (message: RuntimeStatesMessage) => void)({
    moved: [{ conversation: 'active', state: { is: 'needs-you' } }],
    kept: [],
    published: { epoch, seq: 9 },
  })
  read.mockRejectedValue(new Error('fictional read failure'))
  await refresh(view)
  expect(view.all('conversations-error')).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(2_000)
  expect(view.q('conversations-error').textContent).toContain('fictional read failure')
  await vi.advanceTimersByTimeAsync(2_000)
  expect(read).toHaveBeenCalledTimes(6)
  expect(listed(view, 'kept')).not.toBeNull()
  const partial = answer(3, 3, ['active'])
  read.mockResolvedValue({
    ...partial,
    published: {
      ...partial.published,
      covers: { population: 'listing', complete: false, ids: ['active'] },
    },
  })
  await vi.advanceTimersByTimeAsync(1_000)
  await tick()
  expect(listed(view, 'kept')).not.toBeNull()
  expect(listed(view, 'active')?.state.is).toBe('needs-you')
  expect(view.all('conversations-error')).toHaveLength(0)
})

it('keeps the exact Recent total with the accepted coverage, then recovers it after incomplete reads', async () => {
  const read = vi.fn().mockResolvedValue(answer(4, 4, ['kept', 'older']))
  const view = rail(read)
  await tick()
  const count = () => view.q('rail-count-recent').textContent?.trim()
  expect(count()).toBe('2 of 2')

  read.mockResolvedValue({ refused: 'outdated refusal', published: { epoch, seq: 3 } })
  await refresh(view)
  expect(count()).toBe('2 of 2')

  const partial = answer(5, 5, ['kept'])
  read.mockResolvedValue({
    ...partial,
    published: {
      ...partial.published,
      covers: { population: 'listing', complete: false, ids: ['kept'] },
    },
  })
  await refresh(view)
  expect(count()).toBe('2 shown')
  expect(view.all('open-session-older')).toHaveLength(1)

  read.mockResolvedValue(answer(4, 6, ['outdated']))
  await refresh(view)
  expect(count()).toBe('2 shown')
  expect(view.all('open-session-outdated')).toHaveLength(0)

  read.mockResolvedValue(answer(6, 7, ['kept'], true))
  await refresh(view)
  expect(count()).toBe('1 of 1')

  read.mockResolvedValue(answer(6, 8, ['kept']))
  await refresh(view)
  expect(count()).toBe('1 of 1')

  read.mockResolvedValue({ refused: 'current refusal', published: { epoch, seq: 6 } })
  await refresh(view)
  expect(count()).toBe('1 shown')
  expect(view.all('open-session-kept')).toHaveLength(1)
  read.mockResolvedValue(answer(7, 9, ['kept', 'new']))
  await refresh(view)
  expect(count()).toBe('2 of 2')
})

it('keeps the Recent total on an overtaken full answer while it reads again', async () => {
  const read = vi.fn().mockResolvedValue(answer(1, 1, ['kept', 'older']))
  const view = rail(read)
  await tick()
  const count = () => view.q('rail-count-recent').textContent?.trim()
  expect(count()).toBe('2 of 2')

  read.mockResolvedValue(answer(1, 2, ['kept', 'older', 'new'], true))
  await refresh(view)
  expect(count()).toBe('3 of 3')
  expect(read).toHaveBeenCalledTimes(2)

  read.mockResolvedValue(answer(1, 3, ['kept', 'older', 'new']))
  await vi.advanceTimersByTimeAsync(1_000)
  await tick()
  expect(read).toHaveBeenCalledTimes(3)
  expect(count()).toBe('3 of 3')

  read.mockRejectedValue(new Error('fictional read failure'))
  await refresh(view)
  expect(count()).toBe('3 shown')
})

it('cancels a retry when the app closes', async () => {
  const read = vi.fn().mockRejectedValue(new Error('fictional unavailable'))
  rail(read)
  await tick()
  ;(appClosing as Ref<boolean>).value = true
  await vi.advanceTimersByTimeAsync(5_000)
  expect(read).toHaveBeenCalledOnce()
})

it('invalidates only the old workspace and cancels pending timers on unmount', async () => {
  const workspace = ref('/first')
  const reset = vi.fn()
  let recovery!: ReturnType<typeof useConversationListRecovery>
  const view = mount(
    defineComponent({
      setup() {
        recovery = useConversationListRecovery(() => workspace.value, reset)
        return () => h('div')
      },
    }),
    {},
  )
  const old = recovery.begin()!
  workspace.value = '/second'
  expect(reset).toHaveBeenCalledOnce()
  expect(recovery.current(old)).toBe(false)
  const next = recovery.begin()!
  expect(recovery.current(next)).toBe(true)
  const refresh = vi.fn()
  recovery.finish(old, true, refresh)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(refresh).not.toHaveBeenCalled()
  recovery.finish(next, true, refresh)
  view.unmount()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(refresh).not.toHaveBeenCalled()
  expect(recovery.current(next)).toBe(false)
})

it('does not publish an in-flight result after unmount', async () => {
  const first = pending()
  const read = vi.fn(() => first.promise)
  const view = rail(read)
  view.unmount()
  first.resolve(answer(1, 1, ['late']))
  await tick()
  expect(listed(view, 'late')).toBeNull()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(read).toHaveBeenCalledOnce()
})

it('ignores older pushes but retains pushes at or beyond the listing floor', async () => {
  const view = rail(async () => answer(10, 1, ['shown']))
  await tick()
  ;(view.vm.hearStates as (message: RuntimeStatesMessage) => void)({
    moved: [{ conversation: 'shown', state: { is: 'needs-you' } }],
    kept: [],
    published: { epoch, seq: 9 },
  })
  await tick()
  expect(listed(view, 'shown')?.state.is).toBe('idle')
  ;(view.vm.hearStates as (message: RuntimeStatesMessage) => void)({
    moved: [{ conversation: 'shown', state: { is: 'needs-you' } }],
    kept: [],
    published: { epoch, seq: 10 },
  })
  await tick()
  expect(listed(view, 'shown')?.state.is).toBe('needs-you')
  ;(view.vm.hearStates as (message: RuntimeStatesMessage) => void)({
    moved: [{ conversation: 'shown', state: { is: 'idle' } }],
    kept: [],
    published: { epoch, seq: 11 },
  })
  await tick()
  expect(listed(view, 'shown')?.state.is).toBe('idle')
})

it('does not replay omitted provider facts from a partial listing', async () => {
  const initial = answer(1, 1, ['included', 'omitted'])
  const read = vi.fn().mockResolvedValue({
    ...initial,
    unresumable: initial.unresumable.map((row) => ({
      ...row,
      providerBlock: null,
      providerBlockStatus: 'current',
    })),
  })
  const view = rail(read)
  await tick()
  const blocked = { provider: 'codex' as const, resetsAt: null }
  ;(view.vm.hearStates as (message: RuntimeStatesMessage) => void)({
    moved: [
      {
        conversation: 'omitted',
        state: { is: 'idle' },
        providerBlock: blocked,
        providerBlockStatus: 'current',
      },
    ],
    kept: [],
    published: { epoch, seq: 2 },
  })
  await tick()
  expect(listed(view, 'omitted')?.providerBlock).toEqual(blocked)
  const partial = answer(3, 2, ['included'])
  read.mockResolvedValue({
    ...partial,
    published: {
      ...partial.published,
      covers: { population: 'listing', complete: false, ids: ['included'] },
    },
  })
  await refresh(view)
  expect(listed(view, 'omitted')?.providerBlock).toEqual(blocked)
})

it('does not report an exact BroBot total after an incomplete listing', async () => {
  // The fold is saved, so keep this test's preference in its own storage.
  vi.stubGlobal('localStorage', memoryStorage())
  const full = answer(1, 1, ['one', 'two'])
  const all = full.unresumable.map((row) => ({ ...row, profileId: 'brobot' }))
  const read = vi.fn().mockResolvedValue({ ...full, unresumable: all })
  const view = rail(read)
  await tick()
  expect(view.q('rail-count-brobot').textContent?.trim()).toBe('2')

  read.mockResolvedValue({
    ...answer(2, 2, ['two']),
    unresumable: [all[1]!],
    published: {
      epoch,
      seq: 2,
      covers: { population: 'listing', complete: false, ids: ['two'] },
    },
  })
  await refresh(view)
  await nextTick()
  expect(view.all('open-session-one')).toHaveLength(1)
  expect(view.all('open-session-two')).toHaveLength(1)
  expect(view.q('rail-count-brobot').textContent?.trim()).toBe('2 shown')
  view.q('rail-toggle-brobot').click()
  await nextTick()
  expect(view.all('rail-count-brobot')).toHaveLength(0)
})

it('reads nothing while there is nothing to read from, and stops retrying when the link drops', async () => {
  const linked = ref(true)
  const read = vi.fn(async (): Promise<ListingAnswer> => {
    throw new Error('Connection lost.')
  })
  const reads = { listConversations: read, listRecentConversations: async () => [] }
  let list!: ReturnType<typeof useRecoveredConversationList>
  mount(
    defineComponent({
      setup() {
        list = useRecoveredConversationList(
          () => null,
          () => (linked.value ? reads : null),
          () => undefined,
        )
        return () => h('div')
      },
    }),
    {},
  )
  void list.refreshListed()
  await tick()
  expect(read).toHaveBeenCalledOnce()
  // The failed read asks again a second later, as long as there is something to ask.
  await vi.advanceTimersByTimeAsync(1_000)
  expect(read).toHaveBeenCalledTimes(2)
  linked.value = false
  await vi.advanceTimersByTimeAsync(10_000)
  expect(read).toHaveBeenCalledTimes(2)
  await list.refreshListed()
  expect(read).toHaveBeenCalledTimes(2)
  linked.value = true
  void list.refreshListed()
  await tick()
  expect(read).toHaveBeenCalledTimes(3)
})

it('reads nothing while the window is hidden, and once when it is back', async () => {
  const read = vi.fn().mockResolvedValue(answer(1, 1, ['kept']))
  const view = rail(read)
  await tick()
  // Overtaken just before the window is hidden: the read owed to that waits too.
  read.mockResolvedValue(answer(1, 2, ['kept'], true))
  await refresh(view)
  expect(read).toHaveBeenCalledTimes(2)
  sight('hidden')
  let answered = 0
  for (let n = 0; n < 5; n += 1) {
    void refresh(view).then(() => (answered += 1))
    await vi.advanceTimersByTimeAsync(60_000)
  }
  expect(read).toHaveBeenCalledTimes(2)
  expect(answered, 'whoever asked waits for the list that answers them').toBe(0)
  // What an agent is doing is pushed, so the list still knows it.
  ;(view.vm.hearStates as (message: RuntimeStatesMessage) => void)({
    moved: [{ conversation: 'kept', state: { is: 'needs-you' } }],
    kept: [],
    published: { epoch, seq: 2 },
  })
  await tick()
  expect(listed(view, 'kept')?.state.is).toBe('needs-you')

  read.mockResolvedValue(answer(3, 3, ['new']))
  sight('visible')
  await tick()
  expect(read).toHaveBeenCalledTimes(3)
  expect(answered).toBe(5)
  expect(listed(view, 'new')).not.toBeNull()
  expect(listed(view, 'kept')).toBeNull()
  await vi.advanceTimersByTimeAsync(59_000)
  expect(read).toHaveBeenCalledTimes(3)
  // In sight again, the list is read with the next full minute.
  await vi.advanceTimersByTimeAsync(1_000)
  expect(read).toHaveBeenCalledTimes(4)
})

it('reads nothing on coming back when nothing was asked meanwhile', async () => {
  const read = vi.fn().mockResolvedValue(answer(1, 1, ['kept']))
  rail(read)
  await tick()
  sight('hidden')
  await vi.advanceTimersByTimeAsync(50_000)
  sight('visible')
  await vi.advanceTimersByTimeAsync(5_000)
  expect(read).toHaveBeenCalledOnce()
})

it('reads once on coming back after full minutes out of sight', async () => {
  const read = vi.fn().mockResolvedValue(answer(1, 1, ['kept']))
  rail(read)
  await tick()
  sight('hidden')
  await vi.advanceTimersByTimeAsync(200_000)
  expect(read).toHaveBeenCalledOnce()
  sight('visible')
  await vi.advanceTimersByTimeAsync(5_000)
  expect(read).toHaveBeenCalledTimes(2)
})

it('reads the first list in a hidden window, and tries again until it has one', async () => {
  sight('hidden')
  const read = vi.fn().mockRejectedValueOnce(new Error('fictional read failure'))
  read.mockResolvedValue(answer(1, 1, ['first']))
  const view = rail(read)
  await tick()
  expect(read).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1_000)
  await tick()
  expect(read).toHaveBeenCalledTimes(2)
  expect(listed(view, 'first')).not.toBeNull()
  void refresh(view)
  await vi.advanceTimersByTimeAsync(5_000)
  expect(read).toHaveBeenCalledTimes(2)
})
