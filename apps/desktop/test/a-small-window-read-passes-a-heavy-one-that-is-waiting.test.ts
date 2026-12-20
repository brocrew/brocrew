import { describe, expect, it } from 'vitest'
import { WindowWorkerReader } from '../src/main/db/window-worker-reader'
import type { WindowReadQuery } from '../src/main/database/window-read-protocol'
import { ReadWorker, routesResult as routesAnswer } from './helpers/window-read-worker-double'

/** What the worker was sent, in order: each read's id and kind. */
const sentTo = (worker: ReadWorker) =>
  worker.sent.map((message) => {
    const { id, query } = message as { id: number; query: WindowReadQuery }
    return { id, kind: query.kind }
  })
const small = (): WindowReadQuery => ({ kind: 'reconciliation-owners' })
const heavy = (): WindowReadQuery => ({ kind: 'routes' })
const settle = async () => {
  for (let turn = 0; turn < 4; turn++) await Promise.resolve()
}

async function aReaderReadyFor(): Promise<{ worker: ReadWorker; reader: WindowWorkerReader }> {
  const worker = new ReadWorker()
  const reader = new WindowWorkerReader(worker)
  worker.emit('message', { type: 'ready' })
  await settle()
  return { worker, reader }
}

describe('a small window read does not wait behind a heavy one that has not started', () => {
  it('goes to the worker ahead of a heavy read kept back while another heavy read runs', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const running = reader.read(heavy())
    const waiting = reader.read(heavy())
    const meanwhile = reader.read(small())
    for (const read of [running, waiting, meanwhile]) void read.catch(() => {})
    await settle()
    // The second heavy read is kept back; the small one is sent at once, behind the running one.
    expect(sentTo(worker)).toEqual([
      { id: 1, kind: 'routes' },
      { id: 3, kind: 'reconciliation-owners' },
    ])

    worker.emit('message', { type: 'read', id: 1, result: routesAnswer })
    await settle()
    // The running read answered, so the kept back one follows the small one, not the other way.
    expect(sentTo(worker).map((one) => one.id)).toEqual([1, 3, 2])
    await expect(running).resolves.toEqual(routesAnswer)
  })

  it('is not starved by small reads: it goes at the next answer, ahead of any asked after it', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const reads = [reader.read(heavy()), reader.read(heavy())]
    for (let ask = 0; ask < 5; ask++) reads.push(reader.read(small()))
    for (const read of reads) void read.catch(() => {})
    await settle()
    expect(sentTo(worker).map((one) => one.id)).toEqual([1, 3, 4, 5, 6, 7])

    worker.emit('message', { type: 'read', id: 1, result: routesAnswer })
    await settle()
    reads.push(reader.read(small()))
    void reads.at(-1)!.catch(() => {})
    await settle()
    // The heavy read waited for the one before it and the five small ones already sent, no more.
    expect(sentTo(worker).map((one) => one.id)).toEqual([1, 3, 4, 5, 6, 7, 2, 8])
  })

  it('skips a kept back read that was abandoned and sends the next one', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const stop = new AbortController()
    const running = reader.read(heavy())
    const abandoned = reader.read(heavy(), stop.signal)
    const next = reader.read(heavy())
    for (const read of [running, abandoned, next]) void read.catch(() => {})
    await settle()
    stop.abort()
    await settle()
    await expect(abandoned).rejects.toMatchObject({ why: 'unavailable' })

    worker.emit('message', { type: 'read', id: 1, result: routesAnswer })
    await settle()
    expect(sentTo(worker).map((one) => one.id)).toEqual([1, 3])
  })

  it('forgets an abandoned kept back read at once, so asking and abandoning does not grow the list', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const running = reader.read(heavy())
    void running.catch(() => {})
    await settle()
    for (let ask = 0; ask < 40; ask++) {
      const stop = new AbortController()
      const abandoned = reader.read(heavy(), stop.signal)
      await settle()
      stop.abort()
      await expect(abandoned).rejects.toMatchObject({ why: 'unavailable' })
    }
    const next = reader.read(heavy())
    void next.catch(() => {})
    await settle()
    worker.emit('message', { type: 'read', id: 1, result: routesAnswer })
    await settle()
    expect(sentTo(worker).map((one) => one.id)).toEqual([1, 42])
  })

  it('keeps back a read of the saved card requests like the other heavy reads, so a small read passes it', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const running = reader.read(heavy())
    const requests = reader.read({ kind: 'open-requests', requests: ['req_a'] })
    const meanwhile = reader.read(small())
    for (const read of [running, requests, meanwhile]) void read.catch(() => {})
    await settle()
    expect(sentTo(worker).map((one) => one.id)).toEqual([1, 3])

    worker.emit('message', { type: 'read', id: 1, result: routesAnswer })
    await settle()
    expect(sentTo(worker)).toContainEqual({ id: 2, kind: 'open-requests' })
  })

  it('sends the next heavy read when the running one failed', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const running = reader.read(heavy())
    const waiting = reader.read(heavy())
    for (const read of [running, waiting]) void read.catch(() => {})
    await settle()
    worker.emit('message', { type: 'failed', id: 1, reason: 'worker-read-failed' })
    await settle()
    expect(sentTo(worker).map((one) => one.id)).toEqual([1, 2])
    await expect(running).rejects.toMatchObject({ why: 'failed' })
  })
})
