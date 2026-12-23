import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { StartupVerdict } from '../src/shared/recovery'
import type { RecoveryCalls } from '../src/main/recovery/window-calls'

const seen = vi.hoisted(() => ({
  calls: null as unknown,
  sent: [] as unknown[],
}))

vi.mock('electron', () => ({
  app: { relaunch: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  shell: { showItemInFolder: vi.fn(), openExternal: vi.fn() },
}))
vi.mock('../src/main/app-ipc', () => ({ ipcMain: {} }))
vi.mock('../src/main/logging/log', () => ({ sayAtOnce: vi.fn() }))
vi.mock('../src/main/system-zone', () => ({ readTheSystemZoneNow: () => 'UTC' }))
vi.mock('../src/main/recovery/history-reader', () => ({ createHistoryReader: vi.fn() }))
vi.mock('../src/main/recovery-window', () => ({
  openRecoveryWindow: () => ({ isDestroyed: () => false }),
  registerRecoveryIpc: (_ipc: unknown, _window: unknown, calls: unknown) => {
    seen.calls = calls
  },
  tellTheWindow: (_window: unknown, message: unknown) => {
    seen.sent.push(message)
  },
}))

const { createRecoveryWindowLifetime } = await import('../src/main/recovery-window-lifetime')

const lifetime = () =>
  createRecoveryWindowLifetime({
    hidden: () => false,
    actions: () => ({}) as never,
    endProcess: vi.fn(),
  })
const verdictTheWindowWouldAsk = (): StartupVerdict => (seen.calls as RecoveryCalls).current()

beforeEach(() => {
  vi.useFakeTimers()
  seen.calls = null
  seen.sent = []
})
afterEach(() => vi.useRealTimers())

it('a window that opens after the first index began is told which step the update is on', () => {
  const recovery = lifetime()
  recovery.sayWorkingIfItTakesLong('update')
  recovery.sayStep(0, 6)
  expect(seen.calls).toBeNull()
  vi.advanceTimersByTime(2000)
  expect(verdictTheWindowWouldAsk()).toEqual({
    kind: 'working',
    what: 'update',
    step: { done: 0, total: 6 },
  })
})

it('each further step reaches the open window as a new verdict, and the window is not opened again for it', () => {
  const recovery = lifetime()
  recovery.sayWorkingIfItTakesLong('update')
  recovery.sayStep(0, 6)
  vi.advanceTimersByTime(2000)
  seen.sent = []
  recovery.sayStep(1, 6)
  recovery.sayStep(2, 6)
  expect(seen.sent).toEqual([
    { verdict: { kind: 'working', what: 'update', step: { done: 1, total: 6 } } },
    { verdict: { kind: 'working', what: 'update', step: { done: 2, total: 6 } } },
  ])
})

it('a step said when the window is not showing an update draws nothing', () => {
  const recovery = lifetime()
  recovery.sayWorkingIfItTakesLong('check')
  vi.advanceTimersByTime(2000)
  seen.sent = []
  recovery.sayStep(1, 6)
  expect(seen.sent).toEqual([])
  expect(verdictTheWindowWouldAsk()).toEqual({ kind: 'working', what: 'check' })
})

it('an update that has said no step yet is drawn without one', () => {
  const recovery = lifetime()
  recovery.sayWorkingIfItTakesLong('update')
  vi.advanceTimersByTime(2000)
  expect(verdictTheWindowWouldAsk()).toEqual({ kind: 'working', what: 'update' })
})
