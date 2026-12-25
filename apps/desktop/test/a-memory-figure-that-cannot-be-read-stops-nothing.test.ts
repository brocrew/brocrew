import { afterEach, expect, it, vi } from 'vitest'
import { app } from 'electron'
import { startAppMemoryWatch } from '../src/main/app-memory-watch'
import { indexesAtStart } from '../src/main/indexes-at-start'
import { logWarn } from '../src/main/logging/log'

// macOS refuses the program before it starts, and Node throws that at once.
const started = vi.hoisted(() => [] as string[])
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: (program: string) => {
    started.push(program)
    throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' })
  },
  spawn: () => {
    throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' })
  },
}))
vi.mock('electron', () => ({
  app: {
    exit: vi.fn(),
    getAppMetrics: () => [
      { pid: 1, creationTime: 1, type: 'Browser', memory: { workingSetSize: 3 * 1024 * 1024 } },
    ],
  },
}))
vi.mock('../src/main/logging/log', () => ({ logWarn: vi.fn() }))

afterEach(() => vi.useRealTimers())

it('says the agents’ figure could not be read, and reads again, when ps may not be started', async () => {
  vi.useFakeTimers()
  startAppMemoryWatch(() => null)

  await vi.advanceTimersByTimeAsync(30_000)
  expect(logWarn).toHaveBeenCalledWith(
    'memory',
    expect.stringContaining('What its agents hold could not be read.'),
  )

  await vi.advanceTimersByTimeAsync(30_000)
  expect(started.filter((program) => program === 'ps')).toHaveLength(2)
})

it('still quits during an index update when the program that backs the quit may not be started', () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const indexes = indexesAtStart(
    () => {},
    () => {},
  )
  indexes.began()
  indexes.exit(0)
  expect(app.exit).toHaveBeenCalledWith(0)
  expect(said).toHaveBeenCalled()
  said.mockRestore()
})
