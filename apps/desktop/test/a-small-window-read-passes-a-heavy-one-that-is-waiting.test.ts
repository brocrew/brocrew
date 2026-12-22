import { describe, expect, it } from 'vitest'
import { WindowWorkerReader } from '../src/main/db/window-worker-reader'
import type { WindowReadQuery } from '../src/main/database/window-read-protocol'
import { askingAs } from '../src/main/window-read-askers'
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
/** The worker ends the read it was sent last, as a failure, which frees it for the next. */
const theWorkerEnds = async (worker: ReadWorker, id: number) => {
  expect(sentTo(worker).at(-1)?.id).toBe(id)
  worker.emit('message', { type: 'failed', id, reason: 'worker-read-failed' })
  await settle()
}
/** The worker ends each read it is sent until none is left: the ids in the order it ran them. */
const theWorkerRunsEverything = async (worker: ReadWorker): Promise<number[]> => {
  const ended = new Set<number>()
  let last = sentTo(worker).at(-1)?.id
  while (last !== undefined && !ended.has(last)) {
    ended.add(last)
    await theWorkerEnds(worker, last)
    last = sentTo(worker).at(-1)?.id
  }
  return sentTo(worker).map((one) => one.id)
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
    // The worker runs one read at a time: the others wait until it is free.
    expect(sentTo(worker)).toEqual([{ id: 1, kind: 'routes' }])

    worker.emit('message', { type: 'read', id: 1, result: routesAnswer })
    await settle()
    await expect(running).resolves.toEqual(routesAnswer)
    // The kept back heavy read follows the small one, not the other way.
    expect(sentTo(worker)).toEqual([
      { id: 1, kind: 'routes' },
      { id: 3, kind: 'reconciliation-owners' },
    ])
    await theWorkerEnds(worker, 3)
    expect(sentTo(worker).map((one) => one.id)).toEqual([1, 3, 2])
  })

  it('is not starved by small reads: it goes at the next answer, ahead of any asked after it', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const reads = [reader.read(heavy()), reader.read(heavy())]
    for (let ask = 0; ask < 5; ask++) reads.push(reader.read(small()))
    for (const read of reads) void read.catch(() => {})
    await settle()
    await theWorkerEnds(worker, 1)
    reads.push(reader.read(small()))
    void reads.at(-1)!.catch(() => {})
    // The heavy read waited for the one before it and the five small ones asked meanwhile, no more.
    expect(await theWorkerRunsEverything(worker)).toEqual([1, 3, 4, 5, 6, 7, 2, 8])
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
    expect(await theWorkerRunsEverything(worker)).toEqual([1, 3, 2])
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

  it('an abandoned heavy read that was waiting to be sent lets the one kept back behind it go', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const stop = new AbortController()
    const running = reader.read(small())
    const sent = reader.read(heavy(), stop.signal)
    const keptBack = reader.read(heavy())
    for (const read of [running, sent, keptBack]) void read.catch(() => {})
    await settle()
    stop.abort()
    await settle()
    expect(await theWorkerRunsEverything(worker)).toEqual([1, 3])
  })
})

describe("a read a person's window or phone asked for goes ahead of every read that has not started", () => {
  const aPersonAsks = (reader: WindowWorkerReader, query: WindowReadQuery) =>
    askingAs('listConversations', () => reader.read(query), true)

  it('waits only for the read the worker is running', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const reads = [reader.read(small()), reader.read(heavy()), reader.read(small())]
    reads.push(aPersonAsks(reader, { kind: 'listing' }))
    reads.push(aPersonAsks(reader, { kind: 'incidents' }))
    reads.push(reader.read(small()))
    for (const read of reads) void read.catch(() => {})
    await settle()
    // Neither of the person's heavy reads is kept back behind the heavy read sent before them.
    expect(await theWorkerRunsEverything(worker)).toEqual([1, 4, 5, 2, 3, 6])
  })

  it('goes ahead of reads asked without a person, here and in everything they await', async () => {
    const { worker, reader } = await aReaderReadyFor()
    const reads = [reader.read(small()), reader.read(small())]
    reads.push(
      askingAs('state publish', async () => {
        await Promise.resolve()
        return reader.read(small())
      }),
    )
    reads.push(
      askingAs(
        'personsQueue',
        async () => {
          await Promise.resolve()
          return reader.read(small())
        },
        true,
      ),
    )
    for (const read of reads) void read.catch(() => {})
    await settle()
    expect(await theWorkerRunsEverything(worker)).toEqual([1, 4, 2, 3])
  })

  it("is not a read that work the person's command started asks once the command has answered", async () => {
    const { worker, reader } = await aReaderReadyFor()
    const reads: Promise<unknown>[] = [reader.read(small()), reader.read(small())]
    let later: (() => void) | undefined
    const itsPumpRead = new Promise<unknown>((resolve) => {
      later = () => resolve(reader.read(heavy()))
    })
    await askingAs(
      'createSession',
      async () => {
        // A conversation's event pump, started by the command and going on after it.
        setTimeout(() => later?.(), 0)
      },
      true,
    )
    await new Promise((resolve) => setTimeout(resolve, 5))
    reads.push(itsPumpRead)
    for (const read of reads) void read.catch(() => {})
    await settle()
    expect(await theWorkerRunsEverything(worker)).toEqual([1, 2, 3])
  })
})
