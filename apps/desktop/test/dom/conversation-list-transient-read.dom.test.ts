import { listingOf } from '../lib/listing-of'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import type { ResumableSessionInfo, RuntimeStatesMessage } from '../../src/shared/runtime-ipc'
import { providersBridge } from '../../look/fixtures/providers'
import { workerRows } from './parallel-workers-fixture'
import { mount, unmountAll } from './harness'

const unavailable = new Error('The window’s record could not be read. Please try again.')
const rows = workerRows(1)
async function flush() {
  for (let hop = 0; hop < 12; hop++) await Promise.resolve()
  await nextTick()
}
afterEach(() => {
  unmountAll()
  vi.useRealTimers()
  delete (window as { api?: unknown }).api
})
function open(read = vi.fn(async () => rows)) {
  providersBridge()
  window.api.runtime.listResumable = read
  window.api.runtime.listUnresumable = vi.fn(async () => [])
  window.api.runtime.listConversations = listingOf(
    () => window.api.runtime.listResumable(),
    () => window.api.runtime.listUnresumable(),
  )
  vi.useFakeTimers()
  // The rail reads its list with every full minute, so each test starts right after one.
  vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'))
  const workspace = reactive({ path: '/fictional/first', name: 'First', isDefault: false })
  const rail = ref<{
    refreshResumable(): Promise<void>
    hearStates(message: RuntimeStatesMessage): void
    theOneList: readonly ListedConversation[] | null
  } | null>(null)
  const m = mount(
    defineComponent(
      () => () =>
        h(SideRail, {
          ref: rail,
          open: [],
          activeId: null,
          place: null,
          workspaceFolder: workspace,
        }),
    ),
    {},
  )
  return { m, rail, read, workspace, refresh: () => rail.value!.refreshResumable() }
}
const count = (out: ReturnType<typeof open>) =>
  out.m.host.querySelectorAll('[data-cy^="open-session-"]').length
const errors = (out: ReturnType<typeof open>) => out.m.all('conversations-error')
const loading = (out: ReturnType<typeof open>) => out.m.all('conversations-loading')

it('shows loading until the first list answer is accepted', async () => {
  let answer!: (value: ResumableSessionInfo[]) => void
  const out = open(
    vi.fn(
      () =>
        new Promise<ResumableSessionInfo[]>((resolve) => {
          answer = resolve
        }),
    ),
  )
  await flush()
  expect(loading(out)).toHaveLength(1)
  expect(loading(out)[0]!.textContent?.trim()).toBe('Loading conversations…')
  answer(rows)
  await flush()
  expect(count(out)).toBe(1)
  expect(loading(out)).toHaveLength(0)
})

it('the folder arriving after the first read keeps that read: the list is asked for once', async () => {
  providersBridge()
  const read = vi.fn(async () => rows)
  window.api.runtime.listResumable = read
  window.api.runtime.listUnresumable = vi.fn(async () => [])
  window.api.runtime.listConversations = vi.fn(
    listingOf(
      () => window.api.runtime.listResumable(),
      () => window.api.runtime.listUnresumable(),
    ),
  )
  const folder = ref<{ path: string; name: string; isDefault: boolean } | null>(null)
  const m = mount(
    defineComponent(
      () => () =>
        h(SideRail, { open: [], activeId: null, place: null, workspaceFolder: folder.value }),
    ),
    {},
  )
  folder.value = { path: '/fictional/first', name: 'First', isDefault: false }
  await flush()
  expect(window.api.runtime.listConversations).toHaveBeenCalledTimes(1)
  expect(m.host.querySelectorAll('[data-cy^="open-session-"]')).toHaveLength(1)
})

it('does not call an accepted empty list loading', async () => {
  const out = open(vi.fn(async () => []))
  await flush()
  expect(out.rail.value!.theOneList).toEqual([])
  expect(count(out)).toBe(0)
  expect(loading(out)).toHaveLength(0)
})

it('shows loading again while the first read of a different workspace is pending', async () => {
  const out = open()
  await flush()
  expect(loading(out)).toHaveLength(0)
  let answer!: (value: ResumableSessionInfo[]) => void
  out.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve
      }),
  )
  out.workspace.path = '/fictional/second'
  await flush()
  expect(count(out)).toBe(0)
  expect(loading(out)).toHaveLength(1)
  answer([])
  await flush()
  expect(out.rail.value!.theOneList).toEqual([])
  expect(loading(out)).toHaveLength(0)
})

it('keeps the list with no error flash while one background read fails then recovers', async () => {
  const out = open()
  await flush()
  expect(count(out)).toBe(1)
  const flashes: Node[] = []
  const observer = new MutationObserver((changes) => {
    for (const change of changes)
      for (const node of change.addedNodes)
        if (
          node instanceof Element &&
          (node.matches('[data-cy="conversations-error"]') ||
            node.querySelector('[data-cy="conversations-error"]'))
        )
          flashes.push(node)
  })
  observer.observe(out.m.host, { subtree: true, childList: true })
  try {
    out.read.mockRejectedValueOnce(unavailable)
    const refreshed = out.refresh()
    await flush()
    expect(count(out)).toBe(1)
    expect(errors(out)).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(999)
    expect(out.read).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await refreshed
    expect(out.read).toHaveBeenCalledTimes(3)
    expect(count(out)).toBe(1)
    expect(errors(out)).toHaveLength(0)
    expect(flashes).toEqual([])
  } finally {
    observer.disconnect()
  }
})

it('reports sustained failure with the old list and keeps the notice until a successful answer', async () => {
  const out = open()
  await flush()
  out.read.mockRejectedValue(unavailable)
  const refreshed = out.refresh()
  await flush()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(errors(out)).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1_000)
  await refreshed
  expect(out.read).toHaveBeenCalledTimes(4)
  expect(count(out)).toBe(1)
  expect(out.m.q('conversations-error').textContent).toContain(unavailable.message)
  let answer!: (value: ResumableSessionInfo[]) => void
  out.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve
      }),
  )
  const recovery = out.refresh()
  await flush()
  expect(errors(out)).toHaveLength(1)
  answer([])
  await recovery
  expect(count(out)).toBe(0)
  expect(errors(out)).toHaveLength(0)
})

it('initial transient reads stay unknown and recover quietly; no empty list is invented', async () => {
  const read = vi
    .fn(async () => rows)
    .mockRejectedValueOnce(unavailable)
    .mockRejectedValueOnce(unavailable)
  const out = open(read)
  await flush()
  expect(out.rail.value!.theOneList).toBeNull()
  expect(errors(out)).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(out.rail.value!.theOneList).toBeNull()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(count(out)).toBe(1)
  expect(errors(out)).toHaveLength(0)
})

it('initial persistent failure reports the cause after three reads without claiming a known empty list', async () => {
  const out = open(vi.fn(async () => rows).mockRejectedValue(unavailable))
  await flush()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(out.read).toHaveBeenCalledTimes(3)
  expect(out.rail.value!.theOneList).toBeNull()
  expect(out.m.q('conversations-error').textContent).toContain(unavailable.message)
  expect(loading(out)).toHaveLength(0)
})

it('a queued refresh follows the active read and preserves pushes received during each read', async () => {
  const out = open()
  await flush()
  let oldAnswer!: (value: ResumableSessionInfo[]) => void
  let newAnswer!: (value: ResumableSessionInfo[]) => void
  out.read
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          oldAnswer = resolve
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          newAnswer = resolve
        }),
    )
  const older = out.refresh()
  // Asked while that read runs: settles after the read owed to it, not the one running.
  const joined = out.refresh()
  expect(out.read).toHaveBeenCalledTimes(2)
  out.rail.value!.hearStates({
    moved: [{ conversation: rows[0]!.sessionId, state: { is: 'needs-you' } }],
    kept: [],
  })
  oldAnswer([])
  await older
  expect(count(out)).toBe(0)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(out.read).toHaveBeenCalledTimes(3)
  out.rail.value!.hearStates({
    moved: [{ conversation: rows[0]!.sessionId, state: { is: 'active' } }],
    kept: [],
  })
  newAnswer(rows)
  await joined
  await flush()
  expect(count(out)).toBe(1)
  expect(out.rail.value!.theOneList![0]!.state).toEqual({ is: 'active' })
})

it('workspace replacement cancels a retry and rejects a late answer from the old workspace', async () => {
  const out = open()
  await flush()
  out.read.mockRejectedValueOnce(unavailable)
  const retry = out.refresh()
  await flush()
  let oldAnswer!: (value: ResumableSessionInfo[]) => void
  out.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        oldAnswer = resolve
      }),
  )
  const older = out.refresh()
  out.read.mockResolvedValue([])
  out.workspace.path = '/fictional/second'
  await flush()
  expect(count(out)).toBe(0)
  oldAnswer(rows)
  await older
  await retry
  await vi.advanceTimersByTimeAsync(3_000)
  expect(count(out)).toBe(0)
  expect(out.read).toHaveBeenCalledTimes(4)
  expect(errors(out)).toHaveLength(0)
})

it('unmount cancels a scheduled retry without another host call', async () => {
  const out = open(vi.fn(async () => rows).mockRejectedValue(unavailable))
  await flush()
  out.m.unmount()
  await vi.advanceTimersByTimeAsync(3_000)
  expect(out.read).toHaveBeenCalledTimes(1)
})

it('frequent failed refresh notices cannot bypass or restart the two-second quiet window', async () => {
  const out = open()
  await flush()
  out.read.mockRejectedValue(unavailable)
  const first = out.refresh()
  await flush()
  await vi.advanceTimersByTimeAsync(400)
  const second = out.refresh()
  await flush()
  await vi.advanceTimersByTimeAsync(400)
  const third = out.refresh()
  await flush()
  expect(errors(out)).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1_199)
  expect(errors(out)).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1)
  expect(errors(out)).toHaveLength(1)
  await Promise.all([first, second, third])
  expect(out.m.q('conversations-error').textContent).toContain(unavailable.message)
  expect(count(out)).toBe(1)
})

it('a slow failed reply schedules the final attempt at the original deadline', async () => {
  const out = open()
  await flush()
  out.read.mockRejectedValueOnce(unavailable)
  let rejectSlow!: (cause: Error) => void
  out.read.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectSlow = reject
      }),
  )
  out.read.mockRejectedValue(unavailable)
  const refreshed = out.refresh()
  await flush()
  expect(errors(out)).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(out.read).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(900)
  rejectSlow(unavailable)
  await flush()
  await vi.advanceTimersByTimeAsync(99)
  expect(errors(out)).toHaveLength(0)
  expect(out.read).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(1)
  expect(errors(out)).toHaveLength(1)
  await refreshed
  expect(out.read).toHaveBeenCalledTimes(4)
  expect(count(out)).toBe(1)
})

it('changing workspace directly cancels a scheduled retry without a superseding refresh call', async () => {
  const out = open()
  await flush()
  out.read.mockRejectedValueOnce(unavailable)
  const refreshed = out.refresh()
  await flush()
  expect(errors(out)).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(400)
  out.read.mockResolvedValue([])
  out.workspace.path = '/fictional/second'
  await flush()
  await refreshed
  expect(count(out)).toBe(0)
  expect(out.read).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(2_000)
  expect(out.read).toHaveBeenCalledTimes(3)
  expect(errors(out)).toHaveLength(0)
})

it('a refresh asked while a read runs is answered when the rail goes away before that read ends', async () => {
  const out = open()
  await flush()
  out.read.mockImplementationOnce(() => new Promise<ResumableSessionInfo[]>(() => {}))
  void out.refresh()
  let answered = false
  void out.refresh().then(() => (answered = true))
  await flush()
  expect(answered).toBe(false)
  out.m.unmount()
  await flush()
  expect(answered).toBe(true)
})
