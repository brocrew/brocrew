import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LimitsReaderLifetime } from '../src/main/database/limits-reader-lifetime'
import type { LimitsReadResult } from '../src/main/database/limits-read-protocol'
import { FakeLimitsWorker } from './helpers/fake-limits-worker'

const context = { capturedAt: 10, signInChangedAt: {}, usage: {} }
const walk = {
  walk: 'every-provider-wall-recently-recorded' as const,
  rows: [],
  ledgers: 0,
  rowsUnread: 0,
}
function resultFor(worker: FakeLimitsWorker): LimitsReadResult {
  const input = worker.calls.at(-1)!
  return {
    operation: input.operation,
    databaseEpoch: input.databaseEpoch,
    signInEpoch: input.signInEpoch,
    inputCapturedAt: input.capturedAt,
    readStartedAt: 11,
    snapshotPinStartedAt: 11,
    snapshotPinnedAt: 12,
    evaluatedAt: 13,
    readFinishedAt: 14,
    canonical: walk,
    display: walk,
    measured: { rows: 0, bytes: 0, statements: 1 },
  }
}

describe('a limits worker that fails or quits', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const tick = () => vi.advanceTimersByTimeAsync(0)

  /** Workers that exit only when told they died; the first says ready unless `opens` is false. */
  function setup(opens = true) {
    const workers: FakeLimitsWorker[] = []
    const changed = vi.fn()
    const start = vi.fn(() => {
      const worker = new FakeLimitsWorker(false, opens || workers.length > 0)
      vi.spyOn(worker, 'terminate')
      workers.push(worker)
      return worker
    })
    const lifetime = new LimitsReaderLifetime('fictional.sqlite', start, changed)
    const told = () => changed.mock.calls.map(([change]) => (change as { why: string }).why)
    return { workers, start, lifetime, told }
  }

  it.each(['operation', 'databaseEpoch', 'signInEpoch', 'inputCapturedAt'] as const)(
    'a reply with the wrong %s fails the read, tells the window once, and waits for the exit before a replacement',
    async (field) => {
      const { workers, start, lifetime, told } = setup()
      const answer = lifetime.read(context).catch((error: unknown) => error)
      await tick()
      workers[0]!.answer({ ...resultFor(workers[0]!), [field]: 99 })
      expect(await answer).toMatchObject({ why: 'failed' })
      expect(told()).toEqual(['unavailable'])
      expect(workers[0]!.closes).toBe(1)
      expect(workers[0]!.terminate).not.toHaveBeenCalled()
      const next = lifetime.read(context)
      await tick()
      expect(start).toHaveBeenCalledTimes(1)
      workers[0]!.died()
      await tick()
      expect(start).toHaveBeenCalledTimes(2)
      workers[1]!.answer(resultFor(workers[1]!))
      expect((await next).operation).toBe(2)
      expect(told()).toEqual(['unavailable'])
      const closed = lifetime.close()
      workers[1]!.died()
      await closed
    },
  )

  it('a worker error fails the read; the replacement answers the next one', async () => {
    const { workers, lifetime, told } = setup()
    const answer = lifetime.read(context).catch((error: unknown) => error)
    await tick()
    workers[0]!.emit('error', new Error('fictional crash'))
    expect(await answer).toMatchObject({ why: 'failed' })
    workers[0]!.died()
    const next = lifetime.read(context)
    await tick()
    workers[1]!.answer(resultFor(workers[1]!))
    expect((await next).operation).toBe(2)
    expect(told()).toEqual(['unavailable'])
    const closed = lifetime.close()
    workers[1]!.died()
    await closed
  })

  it('a worker whose database does not open fails the read and tells the window', async () => {
    const { workers, lifetime, told } = setup(false)
    const answer = lifetime.read(context).catch((error: unknown) => error)
    await tick()
    expect(workers[0]!.calls).toEqual([])
    workers[0]!.died()
    expect(await answer).toMatchObject({ why: 'failed' })
    expect(told()).toEqual(['unavailable'])
    await lifetime.close()
  })

  it('the engine’s overflow refuses that read only: the same worker answers the next', async () => {
    const { workers, start, lifetime, told } = setup()
    const answer = lifetime.read(context).catch((error: unknown) => error)
    await tick()
    workers[0]!.answer({ refused: 'overflow' })
    expect(await answer).toMatchObject({ why: 'overflow' })
    const next = lifetime.read(context)
    await tick()
    workers[0]!.answer(resultFor(workers[0]!))
    expect((await next).operation).toBe(2)
    expect(start).toHaveBeenCalledTimes(1)
    expect(told()).toEqual([])
    const closed = lifetime.close()
    workers[0]!.died()
    await closed
  })

  it('quit asks the worker to close, never terminates it, and ends only at its exit', async () => {
    const { workers, lifetime, told } = setup()
    const answer = lifetime.read(context).catch((error: unknown) => error)
    await tick()
    let ended = false
    const closing = lifetime.close().then(() => {
      ended = true
    })
    expect(await answer).toMatchObject({ why: 'changed' })
    await vi.advanceTimersByTimeAsync(3000)
    expect(ended).toBe(false)
    expect(workers[0]!.closes).toBe(1)
    expect(workers[0]!.terminate).not.toHaveBeenCalled()
    workers[0]!.died()
    await closing
    expect(ended).toBe(true)
    expect(told()).toEqual(['closed'])
  })
})
