import { EventEmitter } from 'node:events'
import { Worker } from 'node:worker_threads'
import { afterEach, expect, it, vi } from 'vitest'
import { PastWorkSearchReader } from '../src/main/database/past-work-search-reader'
import type { PastWorkSource } from '../src/shared/past-work-search'

const source: PastWorkSource = {
  file: 'fictional-records.db',
  profile: 'fictional-profile',
  externalVersion: 0,
  versions: [['fictional-conversation', 1]],
  next: null,
}
const found = { ok: true, hits: [], complete: true, next_cursor: null } as const
const unavailable = { ok: false, reason: 'unavailable' } as const
const page = { turns: [], older: false, matched: 0, readAt: 1, lastExchange: null }
const query = { back: 1, search: null }

type Read = { type: 'read'; id: number; request: { type: string; words?: string } }

/** A worker the test makes ready, and that answers only when the test says. */
function aHeldWorker() {
  const events = new EventEmitter()
  const posted: (Read | { type: 'close' })[] = []
  const worker = Object.assign(events, {
    postMessage(message: Read | { type: 'close' }) {
      posted.push(message)
      if (message.type === 'close') queueMicrotask(() => events.emit('exit', 0))
    },
    terminate: async () => 0,
  })
  const reads = () => posted.filter((message): message is Read => message.type === 'read')
  const answer = (result: unknown) =>
    events.emit('message', { type: 'read', id: reads().at(-1)!.id, result })
  return { worker, posted, reads, answer, ready: () => events.emit('message', { type: 'ready' }) }
}

afterEach(() => {
  vi.useRealTimers()
})

it('answers a worker crash with an error and restarts for the next search', async () => {
  let starts = 0
  let replacementExit: Promise<number> | undefined
  const replacementErrors: string[] = []
  const reader = new PastWorkSearchReader(() => {
    starts++
    const worker = new Worker(
      starts === 1
        ? `const { parentPort } = require('node:worker_threads');
           parentPort.postMessage({ type: 'ready' });
           parentPort.on('message', () => { throw new Error('fictional search worker failure') });`
        : `const { parentPort } = require('node:worker_threads');
           parentPort.postMessage({ type: 'ready' });
           parentPort.on('message', (message) => {
             if (message.type === 'close') { parentPort.close(); return; }
             parentPort.postMessage({ type: 'read', id: message.id, result: ${JSON.stringify(found)} });
           });`,
      { eval: true },
    )
    if (starts === 2) {
      replacementExit = new Promise((resolve) => worker.once('exit', resolve))
      worker.on('error', (error) => replacementErrors.push(error.message))
    }
    return worker
  })
  try {
    await expect(reader.read(source, 'fictional-conversation', 'fictional')).resolves.toEqual(
      unavailable,
    )
    expect(starts).toBe(1)
    await expect(reader.read(source, 'fictional-conversation', 'fictional')).resolves.toEqual(found)
    expect(starts).toBe(2)
  } finally {
    await reader.close()
  }
  expect(replacementExit).toBeDefined()
  expect(await replacementExit).toBe(0)
  expect(replacementErrors).toEqual([])
}, 30_000)

it('answers searches and transcript reads on one worker in the order they were asked', async () => {
  const held = aHeldWorker()
  const start = vi.fn(() => held.worker)
  const reader = new PastWorkSearchReader(start)
  const first = reader.read(source, 'fictional-conversation', 'first')
  const transcript = reader.readTranscript('fictional-conversation', query)
  const second = reader.read(source, 'fictional-conversation', 'second')
  held.ready()
  const asked: string[] = []
  for (const result of [found, page, found]) {
    expect(held.reads()).toHaveLength(asked.length + 1)
    const { request } = held.reads().at(-1)!
    asked.push(request.words ?? request.type)
    held.answer(result)
  }
  expect(asked).toEqual(['first', 'transcript', 'second'])
  await expect(Promise.all([first, transcript, second])).resolves.toEqual([found, page, found])
  expect(start).toHaveBeenCalledTimes(1)
  await reader.close()
})

it('refuses a ninth search while eight wait, and still queues transcript reads', async () => {
  const held = aHeldWorker()
  const reader = new PastWorkSearchReader(() => held.worker)
  const searches = Array.from({ length: 8 }, (_, n) =>
    reader.read(source, 'fictional-conversation', `search ${n}`),
  )
  await expect(reader.read(source, 'fictional-conversation', 'ninth')).resolves.toEqual(unavailable)
  const transcript = reader.readTranscript('fictional-conversation', query)
  held.ready()
  held.answer(found)
  await expect(searches[0]).resolves.toEqual(found)
  const admitted = reader.read(source, 'fictional-conversation', 'admitted')
  for (let n = 1; n < 8; n++) {
    held.answer(found)
    await expect(searches[n]).resolves.toEqual(found)
  }
  held.answer(page)
  await expect(transcript).resolves.toEqual(page)
  expect(held.reads().at(-1)!.request.words).toBe('admitted')
  held.answer(found)
  await expect(admitted).resolves.toEqual(found)
  await reader.close()
})

it('gives a search a 180 s backstop and a transcript read none', async () => {
  vi.useFakeTimers()
  const workers = [aHeldWorker(), aHeldWorker()]
  let starts = 0
  const reader = new PastWorkSearchReader(() => workers[starts++]!.worker)
  const transcript = reader.readTranscript('fictional-conversation', query)
  workers[0]!.ready()
  await vi.advanceTimersByTimeAsync(600_000)
  expect(workers[0]!.posted.map((message) => message.type)).toEqual(['read'])
  workers[0]!.answer(page)
  await expect(transcript).resolves.toEqual(page)

  const search = reader.read(source, 'fictional-conversation', 'hangs')
  await vi.advanceTimersByTimeAsync(179_999)
  expect(workers[0]!.posted.map((message) => message.type)).toEqual(['read', 'read'])
  await vi.advanceTimersByTimeAsync(1)
  await expect(search).resolves.toEqual(unavailable)
  expect(workers[0]!.posted.at(-1)).toEqual({ type: 'close' })

  const next = reader.read(source, 'fictional-conversation', 'after')
  await vi.advanceTimersByTimeAsync(0)
  expect(starts).toBe(2)
  workers[1]!.ready()
  workers[1]!.answer(found)
  await expect(next).resolves.toEqual(found)
  await reader.close()
})
