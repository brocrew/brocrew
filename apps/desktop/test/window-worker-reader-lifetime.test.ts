import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { WindowReaderLifetime, WindowWorkerReader } from '../src/main/db/window-worker-reader'
import {
  WINDOW_READ_BOUNDS,
  WindowReadUnavailable,
  whyTheWorkerMissed,
} from '../src/main/database/window-reads'
import { ReadWorker, routesResult as result } from './helpers/window-read-worker-double'

const drain = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('window reader owns its native connection until confirmed exit', () => {
  it('reports the owners and ages at the cap without releasing a cancelled posted read', async () => {
    const worker = new ReadWorker()
    const timing = vi.fn()
    const reader = new WindowWorkerReader(worker, timing)
    const stop = new AbortController()
    const reads = Array.from({ length: WINDOW_READ_BOUNDS.pending }, (_, index) =>
      reader.read({ kind: 'routes' }, index === 0 ? stop.signal : undefined),
    )
    const settled = Promise.allSettled(reads)
    try {
      worker.emit('message', { type: 'ready' })
      await drain()
      stop.abort()
      worker.emit('message', { type: 'debug-window-read-timing', id: 1, phase: 'start', atUs: 100 })
      worker.emit('message', { type: 'debug-window-read-timing', id: 1, phase: 'end', atUs: 200 })

      await expect(reader.read({ kind: 'routes' })).rejects.toMatchObject({ why: 'busy' })
      expect(timing).toHaveBeenCalledWith('start', { id: 1, kind: 'routes', atUs: 100 })
      expect(timing).toHaveBeenCalledWith('end', { id: 1, kind: 'routes', atUs: 200 })
      const owners = timing.mock.calls.find(([phase]) => phase === 'busy')?.[1].owners
      expect(owners).toHaveLength(WINDOW_READ_BOUNDS.pending)
      expect(owners?.[0]).toEqual({
        id: 1,
        kind: 'routes',
        phase: 'end',
        cancelled: true,
        ageUs: expect.any(Number),
      })
      // One heavy read is in the worker; the others are kept back, and all of them hold a permit.
      expect(worker.sent).toHaveLength(1)

      worker.emit('message', { type: 'read', id: 1, result })
      await expect(reads[0]).resolves.toEqual(result)
      expect(timing).toHaveBeenCalledWith(
        'release',
        expect.objectContaining({
          id: 1,
          kind: 'routes',
          outcome: 'read',
          receivedUs: expect.any(Number),
        }),
      )
    } finally {
      worker.emit('exit', 0)
      await settled
      await reader.close()
    }
    expect((await settled).slice(1).every((read) => read.status === 'rejected')).toBe(true)
    const releases = timing.mock.calls
      .filter(([phase, facts]) => phase === 'release' && facts.outcome === 'exit')
      .map(([, facts]) => facts)
    expect(releases).toEqual(
      Array.from({ length: WINDOW_READ_BOUNDS.pending - 1 }, (_, index) => ({
        id: index + 2,
        kind: 'routes',
        outcome: 'exit',
        atUs: expect.any(Number),
      })),
    )
  })

  it('keeps permit and reply behavior if the timing writer throws', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker, () => {
      throw new Error('fictional log failure')
    })
    const answer = reader.read({ kind: 'routes' })
    const settled = Promise.allSettled([answer])
    try {
      worker.emit('message', { type: 'ready' })
      await drain()
      worker.emit('message', { type: 'debug-window-read-timing', id: 1, phase: 'start', atUs: 100 })
      worker.emit('message', { type: 'debug-window-read-timing', id: 1, phase: 'end', atUs: 200 })
      worker.emit('message', { type: 'read', id: 1, result })
      await expect(answer).resolves.toEqual(result)
    } finally {
      worker.emit('exit', 0)
      await settled
      await reader.close()
    }
  })

  it.each([false, true])('emits worker phases only for a Debug %s generation', async (debug) => {
    const port = Object.assign(new EventEmitter(), { postMessage: vi.fn(), close: vi.fn() })
    const read = vi.fn(() => result)
    const whole = { folds: 1, ms: 2, top: [['routes', 'sess_fictional', 2]] }
    vi.resetModules()
    vi.doMock('node:worker_threads', async () => ({
      ...(await vi.importActual<typeof import('node:worker_threads')>('node:worker_threads')),
      parentPort: port,
      workerData: { file: 'fictional' },
    }))
    vi.doMock('../src/main/db/window-read-engine', () => ({
      WindowReadEngine: class {
        read = read
        wholeFoldsMade = () => whole
      },
    }))
    vi.stubEnv('BROCREW_WINDOW_READ_TIMING', debug ? '1' : '0')
    try {
      await import('../src/main/db/window-reader.worker')
      expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'ready' })
      port.postMessage.mockClear()
      read.mockImplementationOnce(() => {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200)
        return result
      })
      port.emit('message', { type: 'read', id: 1, query: { kind: 'routes' } })
      read.mockImplementationOnce(() => {
        throw new Error('fictional worker failure')
      })
      port.emit('message', { type: 'read', id: 2, query: { kind: 'routes' } })
      // The end mark carries what the read folded whole (1632), and its own processor time (1484).
      const cpu = { user: expect.any(Number), system: expect.any(Number) }
      const phase = (id: number, phase: 'start' | 'end') => [
        {
          type: 'debug-window-read-timing',
          id,
          phase,
          atUs: expect.any(Number),
          ...(phase === 'end' ? { cpu, whole } : {}),
        },
      ]
      expect(port.postMessage.mock.calls).toEqual([
        ...(debug ? [phase(1, 'start'), phase(1, 'end')] : []),
        // 1516 · a routes answer carries its number among the routes answers posted.
        [{ type: 'read', id: 1, result, seq: 1 }],
        ...(debug ? [phase(2, 'start'), phase(2, 'end')] : []),
        [
          {
            type: 'failed',
            id: 2,
            cause: 'fictional worker failure',
            reason: 'worker-read-failed',
          },
        ],
      ])
      expect(read).toHaveBeenCalledTimes(2)
      if (debug) {
        const [start, end] = port.postMessage.mock.calls.map(([sent]) => sent)
        expect(end.atUs - start.atUs).toBeGreaterThan(150_000)
        expect(end.cpu.user + end.cpu.system, 'a read that waited').toBeLessThan(100_000)
      }
    } finally {
      port.removeAllListeners('message')
      vi.unstubAllEnvs()
      vi.doUnmock('node:worker_threads')
      vi.doUnmock('../src/main/db/window-read-engine')
      vi.resetModules()
    }
  })

  it.each([
    'rows',
    'bytes',
    'reply',
    'sessions',
    'cancelled',
    'worker-read-failed',
    'private raw error',
  ])('retains only a closed worker failure reason: %s', async (reason) => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    const answer = reader.read({ kind: 'routes' })
    worker.emit('message', { type: 'ready' })
    await drain()
    worker.emit('message', { type: 'failed', id: 1, reason })
    await expect(answer).rejects.toMatchObject({
      why: 'failed',
      reason: reason === 'private raw error' ? 'worker-read-failed' : reason,
    })
    worker.emit('exit', 0)
    await reader.close()
  })

  it('includes the read cause in the window error', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    const answer = reader.read({ kind: 'routes' })
    worker.emit('message', { type: 'ready' })
    await drain()
    worker.emit('message', {
      type: 'failed',
      id: 1,
      reason: 'worker-read-failed',
      cause: 'SQLITE_IOERR: fictional disk read failed',
    })
    await expect(answer).rejects.toThrow('SQLITE_IOERR: fictional disk read failed')
    worker.emit('exit', 0)
    await reader.close()
  })

  it('keeps a worker error when exit settles the pending window read', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    const answer = reader.read({ kind: 'routes' })
    worker.emit('error', new Error('fictional worker could not open the database'))
    worker.emit('exit', 1)
    await expect(answer).rejects.toThrow('fictional worker could not open the database')
    await reader.close()
  })

  const givenQuery = { kind: 'work-given-edges' as const, sessionId: 'fictional' }

  it('an abort before ready sends no native job and releases its queued permit', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    const stop = new AbortController()
    const answer = reader.read(givenQuery, stop.signal)
    stop.abort()
    await expect(answer).rejects.toThrow(WindowReadUnavailable)
    worker.emit('message', { type: 'ready' })
    await drain()
    expect(worker.sent).toEqual([])
    await expect(reader.read(givenQuery, stop.signal)).rejects.toThrow(WindowReadUnavailable)
    worker.emit('exit', 0)
    await reader.close()
  })

  it('an abort reaches the native flag but retains the permit until the worker replies', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    const stop = new AbortController()
    const cleanUp = vi.spyOn(stop.signal, 'removeEventListener')
    let settled = false
    const answer = reader.read(givenQuery, stop.signal).catch((error: unknown) => {
      settled = true
      return error
    })
    worker.emit('message', { type: 'ready' })
    await drain()
    const sent = worker.sent[0]
    if (
      sent === null ||
      typeof sent !== 'object' ||
      !('id' in sent) ||
      typeof sent.id !== 'number' ||
      !('cancellation' in sent) ||
      !(sent.cancellation instanceof SharedArrayBuffer)
    )
      throw new Error('Missing native abort flag')
    const flag = new Int32Array(sent.cancellation)
    expect(Atomics.load(flag, 0)).toBe(0)
    const queued = Array.from({ length: WINDOW_READ_BOUNDS.pending - 1 }, () =>
      reader.read({ kind: 'routes' }).catch((error: unknown) => error),
    )
    stop.abort()
    await drain()
    expect(Atomics.load(flag, 0)).toBe(1)
    expect(settled).toBe(false)
    await expect(reader.read({ kind: 'routes' })).rejects.toThrow(WindowReadUnavailable)
    worker.emit('message', { type: 'failed', id: sent.id })
    expect(await answer).toBeInstanceOf(WindowReadUnavailable)
    expect(cleanUp).toHaveBeenCalledOnce()
    const next = reader.read({ kind: 'routes' }).catch((error: unknown) => error)
    await drain()
    // The failed read's answer sent the next heavy read; the one just asked is kept back behind it.
    expect(worker.sent).toHaveLength(2)
    worker.emit('exit', 0)
    await Promise.all([...queued, next])
    await reader.close()
  })
  it('waits for ready, correlates replies and waits for exit on close', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    const answer = reader.read({ kind: 'routes' })
    expect(worker.sent).toEqual([])
    worker.emit('message', { type: 'ready' })
    await drain()
    const sent = worker.sent[0] as { id: number }
    worker.emit('message', { type: 'read', id: sent.id + 1, result })
    worker.emit('message', { type: 'read', id: sent.id, result })
    expect(await answer).toEqual(result)
    let closed = false
    const closing = reader.close().then(() => {
      closed = true
    })
    await drain()
    expect(closed).toBe(false)
    expect(worker.sent.at(-1)).toEqual({ type: 'close' })
    worker.emit('exit', 0)
    await closing
    expect(closed).toBe(true)
    await expect(reader.read({ kind: 'routes' })).rejects.toThrow(WindowReadUnavailable)
  })

  it('an invalid reply reports failure and retains cleanup until cooperative exit', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    let settled = false
    const answer = reader.read({ kind: 'routes' }).catch((error) => {
      settled = true
      return error
    })
    worker.emit('message', { type: 'ready' })
    await drain()
    const sent = worker.sent[0] as { id: number }
    worker.emit('message', { type: 'read', id: sent.id, result: { kind: 'routes', routes: [] } })
    worker.emit('error', new Error('fictional worker failure'))
    await drain()
    expect(worker.terminate).not.toHaveBeenCalled()
    expect(worker.sent.at(-1)).toEqual({ type: 'close' })
    expect(settled).toBe(true)
    let closed = false
    const closing = reader.close().then(() => {
      closed = true
    })
    await drain()
    expect(closed).toBe(false)
    worker.emit('exit', 1)
    await closing
    expect(await answer).toBeInstanceOf(WindowReadUnavailable)
    await reader.close()
  })

  it('bounds queued demand while the worker is starting', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    const answers = Array.from({ length: WINDOW_READ_BOUNDS.pending }, () =>
      reader.read({ kind: 'routes' }).catch((error) => error),
    )
    const overflow = reader.read({ kind: 'routes' })
    await expect(overflow).rejects.toThrow(WindowReadUnavailable)
    await expect(overflow).rejects.toMatchObject({ why: 'busy' })
    expect(worker.sent).toEqual([])
    worker.emit('exit', 1)
    for (const answer of await Promise.all(answers)) {
      expect(answer).toBeInstanceOf(WindowReadUnavailable)
      expect(answer).toMatchObject({ why: 'unavailable' })
    }
    await reader.close()
  })

  it('shutdown refuses a late successful reply and waits for the connection to exit', async () => {
    const worker = new ReadWorker()
    const reader = new WindowWorkerReader(worker)
    const answer = reader.read({ kind: 'routes' }).catch((error) => error)
    worker.emit('message', { type: 'ready' })
    await drain()
    const sent = worker.sent[0] as { id: number }
    const closing = reader.close()
    worker.emit('message', { type: 'read', id: sent.id, result })
    expect(await answer).toBeInstanceOf(WindowReadUnavailable)
    worker.emit('exit', 0)
    await closing
  })

  function lifetime() {
    const workers: ReadWorker[] = []
    const start = vi.fn(() => {
      const worker = new ReadWorker()
      workers.push(worker)
      const reader = new WindowWorkerReader(worker)
      worker.emit('message', { type: 'ready' })
      return reader
    })
    return { lifetime: new WindowReaderLifetime(start), workers, start }
  }

  it('replaces a failed reader once after confirmed exit, with no overlapping connection', async () => {
    const { lifetime: reader, workers, start } = lifetime()
    let settled = false
    const first = reader.read({ kind: 'routes' }).catch((error) => {
      settled = true
      return error
    })
    await drain()
    const initial = workers[0]!
    initial.emit('error', new Error('fictional native failure'))
    await expect(reader.read({ kind: 'routes' })).rejects.toThrow(WindowReadUnavailable)
    expect(start).toHaveBeenCalledOnce()
    expect(settled).toBe(true)
    expect(initial.terminate).not.toHaveBeenCalled()
    expect(initial.sent.at(-1)).toEqual({ type: 'close' })
    initial.emit('exit', 1)
    expect(await first).toBeInstanceOf(WindowReadUnavailable)

    const recovered = reader.read({ kind: 'routes' })
    await drain()
    expect(start).toHaveBeenCalledTimes(2)
    const replacement = workers[1]!
    const sent = replacement.sent[0] as { id: number }
    replacement.emit('message', { type: 'read', id: sent.id, result })
    expect(await recovered).toEqual(result)
    const closing = reader.close()
    replacement.emit('exit', 0)
    await closing
  })

  it('bounds replacement at two readers and gives restart guidance after both fail', async () => {
    const { lifetime: reader, workers, start } = lifetime()
    for (let n = 0; n < 2; n++) {
      const answer = reader.read({ kind: 'routes' }).catch((error) => error)
      await drain()
      workers[n]!.emit('error', new Error('fictional native failure'))
      workers[n]!.emit('exit', 1)
      expect(await answer).toBeInstanceOf(WindowReadUnavailable)
    }
    await expect(reader.read({ kind: 'routes' })).rejects.toThrow('Restart BroCrew')
    expect(start).toHaveBeenCalledTimes(2)
    await reader.close()
  })

  it('quit waits for confirmed exit and prevents a replacement after that exit', async () => {
    const { lifetime: reader, workers, start } = lifetime()
    const answer = reader.read({ kind: 'routes' }).catch((error) => error)
    await drain()
    let closed = false
    const closing = reader.close().then(() => {
      closed = true
    })
    await drain()
    expect(closed).toBe(false)
    await expect(reader.read({ kind: 'routes' })).rejects.toThrow(WindowReadUnavailable)
    expect(start).toHaveBeenCalledOnce()
    workers[0]!.emit('exit', 0)
    expect(await answer).toBeInstanceOf(WindowReadUnavailable)
    await closing
    await expect(reader.read({ kind: 'routes' })).rejects.toThrow(WindowReadUnavailable)
    expect(start).toHaveBeenCalledOnce()
  })

  it('a start failure consumes the bounded retry budget without opening a connection', async () => {
    const start = vi.fn(() => {
      throw new Error('fictional start failure')
    })
    const reader = new WindowReaderLifetime(start)
    await expect(reader.read({ kind: 'routes' })).rejects.toThrow('fictional start failure')
    await expect(reader.read({ kind: 'routes' })).rejects.toThrow('fictional start failure')
    await expect(reader.read({ kind: 'routes' })).rejects.toThrow('fictional start failure')
    expect(start).toHaveBeenCalledTimes(2)
    await reader.close()
  })
})

it('a worker that ran out of memory reaches the window with its headline said once', () => {
  const lost = 'Worker terminated due to reaching memory limit: JS heap out of memory'
  const missed = whyTheWorkerMissed(
    new WindowReadUnavailable('restart', undefined, lost),
    undefined,
  )
  expect((missed as Error).message).toBe(
    `The window’s record could not be read. Restart BroCrew to try again. Cause: ${lost}`,
  )
})
