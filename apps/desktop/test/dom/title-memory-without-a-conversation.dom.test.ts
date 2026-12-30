import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  runtime,
  changed,
  installRuntimeScreenFixture,
  disposeRuntimeScreenFixture,
} from './runtime-screen-fixture'
import { screenFacts, useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { mount } from './harness'
import { openableRow } from './ordinary-rail-rows.fixture'
import { openPanel, panelRead } from './conversation-panel-screen'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(() => {
  installRuntimeScreenFixture()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  screenFacts().update({ forest: null, processMemory: new Map(), memoryUnmeasured: null })
})
afterEach(() => {
  disposeRuntimeScreenFixture()
  vi.restoreAllMocks()
  runtime.processMemory.mockResolvedValue({ conversations: [] })
})

it('reads memory on arrival and focus while no conversation or graph is open', async () => {
  const MB = 1024 ** 2
  runtime.processMemory.mockResolvedValue({
    conversations: [{ conversation: 'fictional-worker', bytes: 240 * MB }],
  })
  const row = openableRow('/fictional/work', 1)
  window.api.runtime.listResumable = async () => [
    {
      ...row,
      sessionId: 'fictional-worker',
      provider: 'codex',
      ref: { ...row.ref, provider: 'codex' },
      running: 'unwatched',
      state: { is: 'active' },
    },
  ]
  const screen = mount(RuntimeScreen, {})
  await expect.poll(() => runtime.processMemory.mock.calls.length).toBeGreaterThan(0)
  await expect.poll(() => screen.all('app-usage-memory')[0]?.textContent).toContain('240 MB')
  expect(useWhoCalledWhom().forest.value).toBeNull()
  expect(runtime.forestReading).not.toHaveBeenCalled()

  // A new agent starts while the window is behind. On refocus the sample reaches the
  // window first, while the list still describes only the original agent.
  vi.mocked(document.hasFocus).mockReturnValue(false)
  runtime.processMemory.mockResolvedValue({
    conversations: [
      { conversation: 'fictional-worker', bytes: 360 * MB },
      { conversation: 'fictional-new-worker', bytes: 120 * MB },
      { conversation: 'fictional-short-lived-worker', bytes: 96 * MB },
    ],
  })
  runtime.processMemory.mockClear()
  vi.mocked(document.hasFocus).mockReturnValue(true)
  window.dispatchEvent(new Event('focus'))
  await expect.poll(() => screen.all('app-usage-memory')[0]?.textContent).toContain('360 MB')
  expect(runtime.processMemory).toHaveBeenCalledTimes(1)

  const memory = useWhoCalledWhom().processMemory
  expect(memory.value.get('fictional-short-lived-worker')).toBe(96 * MB)
  // This worker stops before any list has named it. The stop notice clears its memory
  // immediately, even if the list still has not caught up.
  changed({ what: 'conversations', stopped: ['fictional-short-lived-worker'] })
  expect(memory.value.has('fictional-short-lived-worker')).toBe(false)
  expect(memory.value.get('fictional-new-worker')).toBe(120 * MB)

  const rows = await window.api.runtime.listResumable()
  window.api.runtime.listResumable = async () => [
    ...rows,
    { ...rows[0]!, sessionId: 'fictional-new-worker' },
  ]
  changed({ what: 'conversations' })
  await expect.poll(() => screen.all('app-usage-memory')[0]?.textContent).toContain('480 MB')
  expect(runtime.processMemory).toHaveBeenCalledTimes(1)
  expect(runtime.forestReading).not.toHaveBeenCalled()
})

it('counts memory samples over ten minutes of work notices and samples a drawer on opening', async () => {
  const bytes = 240 * 1024 ** 2
  const workers = Array.from({ length: 5 }, (_, i) => `fictional-worker-${i}`)
  const ids = ['fictional-source', ...workers]
  const rows = ids.map((sessionId) => ({
    ...openableRow('/fictional/work', 1),
    sessionId,
    running: 'unwatched' as const,
    state: { is: 'active' as const },
  }))
  window.api.runtime.listResumable = async () => rows
  runtime.processMemory.mockResolvedValue({
    conversations: ids.map((conversation) => ({ conversation, bytes })),
  })
  runtime.whoCalledWhom.mockResolvedValue(panelRead())
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })

  const screen = await openPanel(RuntimeScreen)
  await expect.poll(() => screen.q('app-usage-memory').textContent).toContain('1.4 GB')
  const flush = () => vi.advanceTimersByTimeAsync(0)
  await flush()
  async function samplesDuringTenMinutes(focused: boolean): Promise<number> {
    vi.mocked(document.hasFocus).mockReturnValue(focused)
    runtime.processMemory.mockClear()
    for (let minute = 0; minute < 10; minute += 1) {
      await vi.advanceTimersByTimeAsync(15_000)
      changed({ what: 'work' })
      await vi.advanceTimersByTimeAsync(45_000)
    }
    return runtime.processMemory.mock.calls.length
  }

  const foreground = await samplesDuringTenMinutes(true)
  const background = await samplesDuringTenMinutes(false)
  expect({ foreground, background }).toEqual({ foreground: 20, background: 0 })

  runtime.processMemory.mockClear()
  vi.mocked(document.hasFocus).mockReturnValue(true)
  window.dispatchEvent(new Event('focus'))
  await flush()
  expect(runtime.processMemory).toHaveBeenCalledTimes(1)

  screen.q('drawer-tab-info').click()
  await flush()
  expect(runtime.processMemory).toHaveBeenCalledTimes(2)
  expect(screen.q('session-process-memory').textContent).toContain('240 MB')

  screen.q('drawer-tab-open').click()
  await flush()
  expect(runtime.processMemory).toHaveBeenCalledTimes(3)

  changed({ what: 'conversations', stopped: [ids[0]!] })
  expect(useWhoCalledWhom().processMemory.value.has(ids[0]!)).toBe(false)
  expect(runtime.processMemory).toHaveBeenCalledTimes(3)
})
