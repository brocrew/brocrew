import { afterEach, describe, expect, it, vi } from 'vitest'
import { WindowWorkerReader } from '../src/main/db/window-worker-reader'
import type { WindowReadQuery } from '../src/main/database/window-read-protocol'
import { ReadWorker } from './helpers/window-read-worker-double'

// Card 1484: a new conversation makes the Dock count ask for the incidents a few times in the first
// second, and the window's list is asked for meanwhile. Heavy reads reach the worker one at a time;
// the ones kept back are sent in kind order, so the list the window waits for goes ahead of the
// routes and of the Dock count's incidents, and none of them waits for ever.
const sentTo = (worker: ReadWorker) =>
  worker.sent.map((message) => {
    const { id, query } = message as { id: number; query: WindowReadQuery }
    return { id, kind: query.kind }
  })
const ids = (worker: ReadWorker) => sentTo(worker).map((one) => one.id)
const settle = async () => {
  for (let turn = 0; turn < 4; turn++) await Promise.resolve()
}
const answered = async (worker: ReadWorker, id: number) => {
  worker.emit('message', { type: 'failed', id, reason: 'worker-read-failed' })
  await settle()
}

async function aReaderReady(): Promise<{ worker: ReadWorker; reader: WindowWorkerReader }> {
  const worker = new ReadWorker()
  const reader = new WindowWorkerReader(worker)
  worker.emit('message', { type: 'ready' })
  await settle()
  return { worker, reader }
}

describe('the heavy reads kept back go in kind order', () => {
  afterEach(() => vi.restoreAllMocks())

  const ask = (reader: WindowWorkerReader, kind: 'incidents' | 'routes' | 'listing') => {
    const read = reader.read({ kind })
    void read.catch(() => {})
    return read
  }

  it('sends the list before the routes and the routes before the incidents, each in the order asked', async () => {
    const { worker, reader } = await aReaderReady()
    ask(reader, 'routes')
    ask(reader, 'incidents')
    ask(reader, 'routes')
    ask(reader, 'listing')
    ask(reader, 'incidents')
    ask(reader, 'listing')
    await settle()
    expect(ids(worker)).toEqual([1])

    for (const done of [1, 4, 6, 3]) await answered(worker, done)
    expect(ids(worker)).toEqual([1, 4, 6, 3, 2])
    for (const done of [2, 5]) await answered(worker, done)
    expect(ids(worker)).toEqual([1, 4, 6, 3, 2, 5])
  })

  it('sends a read kept back for a second ahead of the list, so a busy window cannot starve it', async () => {
    let now = 0n
    vi.spyOn(process.hrtime, 'bigint').mockImplementation(() => now)
    const { worker, reader } = await aReaderReady()
    ask(reader, 'routes') // 1, in the worker
    ask(reader, 'incidents') // 2, kept back
    ask(reader, 'listing') // 3
    await settle()
    await answered(worker, 1)
    expect(ids(worker)).toEqual([1, 3])
    // A new list asked every 400 ms, each answered at once: the incidents read keeps being passed.
    for (const [listing, done] of [
      [4, 3],
      [5, 4],
    ] as const) {
      now += 400_000_000n
      ask(reader, 'listing')
      await settle()
      await answered(worker, done)
      expect(ids(worker).at(-1)).toBe(listing)
    }
    now += 400_000_000n
    ask(reader, 'listing') // 6
    await settle()
    await answered(worker, 5)
    // The incidents read has now been kept back 1.2 s: it goes next, ahead of the list asked after it.
    expect(ids(worker)).toEqual([1, 3, 4, 5, 2])
    await answered(worker, 2)
    expect(ids(worker)).toEqual([1, 3, 4, 5, 2, 6])
  })
})
