import { afterEach, expect, it, vi } from 'vitest'
import { aLibraryHost, filesLibraryFixture } from './helpers/files-library-fixture'
import { pollUntil } from './helpers/test-timing'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import { WaitingCount } from '../src/main/runtime/waiting-count'

// Card 359: the Dock's count is composed inside the window worker's incidents read, so main folds no
// holder for it while a reader runs, and a window's queue read joins that read instead of being
// refused as busy.
afterEach(() => vi.restoreAllMocks())

function aHostWithAReader(gate?: Promise<void>) {
  const f = filesLibraryFixture()
  f.owner('holder')
  f.owner('giver')
  f.store.ensurePersonalRoot('holder', 1)
  const engine = new WindowReadEngine(f.file)
  const read = vi.fn(async (query: Parameters<WindowReadEngine['read']>[0]) => {
    const answer = engine.read(query)
    if (query.kind === 'incidents') await gate
    return answer
  })
  const told: number[] = []
  const host = aLibraryHost(f.directory, {
    store: f.store,
    windowReader: { read, close: async () => engine.close() },
    windowWriterStamp: windowWriterSampler(f.db, () => true),
    limitsWriterStamp: limitsWriterSampler(f.db, () => true),
    waitingCountMoved: (count) => told.push(count),
  })
  return { f, host, read, told }
}

/** The count a host with no reader composes on main, from the same store. */
async function mainCount(f: ReturnType<typeof filesLibraryFixture>): Promise<number> {
  const plain = aLibraryHost(f.directory, { store: f.store })
  try {
    return plain.waitingOnAPerson()
  } finally {
    await plain.closeAll()
  }
}

it('counts from the worker read without folding a holder on main, as main would count', async () => {
  const { f, host, told } = aHostWithAReader()
  try {
    const onMain = vi.spyOn(f.store, 'reconciliationWork')
    expect(host.tellTheWaitingCount()).toBeNull()
    await pollUntil(() => told.length === 1, 'the first count told')
    expect(onMain).not.toHaveBeenCalled()
    expect(told[0]).toBe(await mainCount(f))
  } finally {
    await host.closeAll()
    f.close()
  }
})

it('a queue read made while the count reads joins its incidents read', async () => {
  let open!: () => void
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const { f, host, read, told } = aHostWithAReader(gate)
  try {
    host.tellTheWaitingCount()
    await pollUntil(
      () => read.mock.calls.some(([query]) => query.kind === 'incidents'),
      'the count reading',
    )
    const queue = host.personsQueue()
    open()
    const answer = await queue
    if ('refused' in answer) throw new Error(answer.refused)
    expect(answer.incidents).not.toBeNull()
    await pollUntil(() => told.length === 1, 'the count told')
    expect(told[0]).toBe(await mainCount(f))
  } finally {
    open()
    await host.closeAll()
    f.close()
  }
})

it('a failed served count keeps its last number and tries once more, then waits for a move', async () => {
  const read = vi.fn(() => Promise.reject(new Error('fictional worker gone')))
  const moved = vi.fn()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const count = new WaitingCount(read, moved)
  const settled = () => new Promise((resolve) => setImmediate(resolve))
  expect(count.tell()).toBeNull()
  for (let turn = 0; turn < 5; turn++) await settled()
  expect(read).toHaveBeenCalledTimes(2)
  // A move soon after a read is read when it is quiet; this one comes later.
  await new Promise((resolve) => setTimeout(resolve, 300))
  count.mayHaveMoved()
  for (let turn = 0; turn < 5; turn++) await settled()
  expect(read).toHaveBeenCalledTimes(4)
  expect(moved).not.toHaveBeenCalled()
  expect(warn).toHaveBeenCalledTimes(4)
  count.close()
})
