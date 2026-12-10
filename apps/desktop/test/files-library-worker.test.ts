import { afterEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { Worker } from 'node:worker_threads'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FilesLibraryLifetime } from '../src/main/db/files-library-reader'
import type { ReaderWorker } from '../src/main/db/reader-worker-lifetime'
import { FilesLibraryEngine } from '../src/main/db/files-library-engine'
import { libraryUnavailable, type FilesLibraryResult } from '../src/shared/files-library'
import {
  filesLibraryFixture,
  workspaceQuery,
  libraryContext,
} from './helpers/files-library-fixture'
import { bundleAWorker } from './helpers/bundle-a-worker'

class FictionalWorker extends EventEmitter implements ReaderWorker {
  posted: Record<string, unknown>[] = []
  terminationRequested = false
  postMessage(value: unknown): void {
    this.posted.push(value as Record<string, unknown>)
  }
  terminate(): Promise<number> {
    this.terminationRequested = true
    return Promise.resolve(0)
  }
  ready(): void {
    this.emit('message', { type: 'ready' })
  }
  reply(result: FilesLibraryResult = libraryUnavailable('budget')): void {
    this.emit('message', { type: 'read', id: this.posted.at(-1)!['id'], result })
  }
  exit(): void {
    this.emit('exit', 1)
  }
}
const query = { operation: 'query' as const, query: workspaceQuery }
afterEach(() => vi.useRealTimers())

it('coalesces waiting queries while retaining the native permit through cooperative cancellation', async () => {
  const workers: FictionalWorker[] = []
  const lifetime = new FilesLibraryLifetime(() => {
    const worker = new FictionalWorker()
    workers.push(worker)
    return worker
  })
  const first = lifetime.read(query, libraryContext)
  const worker = workers[0]!
  worker.ready()
  const second = lifetime.read(query, libraryContext)
  const latest = lifetime.read(query, libraryContext)
  expect(await second).toMatchObject({ cause: 'cancelled' })
  expect(worker.posted).toHaveLength(1)
  expect(
    Atomics.load(new Int32Array(worker.posted[0]!['cancellation'] as SharedArrayBuffer), 0),
  ).toBe(1)
  worker.reply()
  expect(await first).toMatchObject({ cause: 'cancelled' })
  expect(worker.posted).toHaveLength(2)
  worker.reply()
  expect(await latest).toMatchObject({ cause: 'budget' })
  expect(workers).toHaveLength(1)
  expect(worker.terminationRequested).toBe(false)
  const retry = lifetime.read(query, libraryContext)
  worker.reply(libraryUnavailable('metadata', 8, 1))
  expect(await retry).toMatchObject({ cause: 'metadata', unread: 1 })
  const closed = lifetime.close()
  worker.exit()
  await closed
})

it('answers a page the worker has read when a file is opened before the page arrives', async () => {
  const f = filesLibraryFixture()
  f.example()
  try {
    // What the worker answers, read from the same fixture: the first two files, the next page and
    // the first file's keeps.
    const first = f.engine.read({ ...query, size: 2 }, libraryContext)
    if (first.type !== 'files' || first.next === null) throw new Error(JSON.stringify(first))
    const page = { operation: 'page' as const, cursor: first.next, size: 2 }
    const opened = {
      operation: 'provenance' as const,
      snapshot: first.snapshot,
      sha256: first.files[0]!.file.sha256,
    }
    const pageAnswer = f.engine.read(page, libraryContext)
    const openedAnswer = f.engine.read(opened, libraryContext)
    expect([pageAnswer.type, openedAnswer.type]).toEqual(['files', 'provenance'])

    const worker = new FictionalWorker()
    const lifetime = new FilesLibraryLifetime(() => worker)
    // The person scrolls: the window asks for the next page.
    const morePlease = lifetime.read(page, libraryContext)
    worker.ready()
    // Before it arrives, they open a file: the preview asks where else it is kept.
    const keepsPlease = lifetime.read(opened, libraryContext)
    worker.reply(pageAnswer)
    worker.reply(openedAnswer)
    expect(await keepsPlease).toMatchObject({ type: 'provenance' })
    expect(await morePlease).toEqual(pageAnswer)
    const closed = lifetime.close()
    worker.exit()
    await closed
  } finally {
    f.close()
  }
})

it('cancels before ready without allocating another native worker', async () => {
  const worker = new FictionalWorker()
  const lifetime = new FilesLibraryLifetime(() => worker)
  const first = lifetime.read(query, libraryContext),
    latest = lifetime.read(query, libraryContext)
  expect(worker.posted).toHaveLength(0)
  worker.ready()
  worker.reply()
  expect(await first).toMatchObject({ cause: 'cancelled' })
  worker.reply()
  await latest
  const closed = lifetime.close()
  worker.exit()
  await closed
})

it('waits for actual exit on timeout, limits replacements and respects the rolling cooldown', async () => {
  vi.useFakeTimers()
  let now = 0
  const workers: FictionalWorker[] = []
  const lifetime = new FilesLibraryLifetime(
    () => {
      const worker = new FictionalWorker()
      workers.push(worker)
      return worker
    },
    () => now,
    20,
  )
  for (let i = 0; i < 4; i++) {
    const read = lifetime.read(query, libraryContext)
    await Promise.resolve()
    const worker = workers[i]!
    expect(worker).toBeDefined()
    worker.ready()
    let settled = false
    void read.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(21)
    expect(worker.terminationRequested).toBe(false)
    expect(worker.posted.at(-1)).toEqual({ type: 'close' })
    expect(settled).toBe(true)
    expect(workers).toHaveLength(i + 1)
    worker.exit()
    expect(await read).toMatchObject({ cause: 'worker' })
  }
  for (let i = 0; i < 3; i++) {
    expect(await lifetime.read(query, libraryContext)).toEqual(libraryUnavailable('busy'))
  }
  expect(workers).toHaveLength(4)
  now = 60_001
  const retry = lifetime.read(query, libraryContext)
  await Promise.resolve()
  workers[4]!.ready()
  workers[4]!.reply()
  expect(await retry).toMatchObject({ cause: 'budget' })
  const closed = lifetime.close()
  workers[4]!.exit()
  await closed
})

it('malformed or oversized worker replies fail closed and release only after exit', async () => {
  const worker = new FictionalWorker()
  const lifetime = new FilesLibraryLifetime(() => worker)
  const read = lifetime.read(query, libraryContext)
  worker.ready()
  worker.emit('message', { type: 'read', id: 1, result: { type: 'files', files: [] } })
  expect(worker.terminationRequested).toBe(false)
  expect(worker.posted.at(-1)).toEqual({ type: 'close' })
  worker.exit()
  expect(await read).toMatchObject({ cause: 'worker' })
  await lifetime.close()
})

it('runs real native worker queries/pages/provenance and closes its owned connection', async () => {
  const f = filesLibraryFixture()
  f.example()
  try {
    const bundled = await bundleAWorker(
      'src/main/db/files-library.worker.ts',
      f.directory,
      'files-library.cjs',
    )
    const lifetime = new FilesLibraryLifetime(
      () => new Worker(bundled, { workerData: { file: f.file } }),
    )
    try {
      const result = await lifetime.read({ ...query, size: 2 }, libraryContext)
      expect(result.type).toBe('files')
      if (result.type !== 'files') throw new Error(JSON.stringify(result))
      expect(result.complete).toBe(false)
      expect([result.totalFiles, result.files.length]).toEqual([2, 2])
      const seen = result.files.map((group) => group.file.sha256)
      let page = result
      while (page.next !== null) {
        const next = await lifetime.read(
          { operation: 'page', cursor: page.next, size: 2 },
          libraryContext,
        )
        if (next.type !== 'files') throw new Error(JSON.stringify(next))
        page = next
        seen.push(...page.files.map((group) => group.file.sha256))
      }
      expect(page.complete).toBe(true)
      expect([page.totalFiles, page.totalKeeps, seen.length, new Set(seen).size]).toEqual([
        16, 22, 16, 16,
      ])
      const provenance = await lifetime.read(
        {
          operation: 'provenance',
          snapshot: result.snapshot,
          sha256: result.files[0]!.file.sha256,
        },
        libraryContext,
      )
      expect(provenance.type).toBe('provenance')
      expect(await lifetime.read({ operation: 'release' }, libraryContext)).toEqual({
        type: 'released',
      })
      expect(
        await lifetime.read({ operation: 'page', cursor: result.next! }, libraryContext),
      ).toMatchObject({ cause: 'cursor-expired' })
    } finally {
      await lifetime.close()
    }
    expect(await lifetime.read(query, libraryContext)).toMatchObject({ cause: 'closed' })
  } finally {
    f.close()
  }
})

it('allows continuing work beyond elapsed time and cooperatively cancels without poisoning retry', () => {
  let now = 0
  const f = filesLibraryFixture()
  f.example()
  const engine = new FilesLibraryEngine(f.file, () => now)
  try {
    let checks = 0
    expect(
      engine.read(query, libraryContext, () => {
        if (++checks === 10) now = 5_001
        return false
      }),
    ).toMatchObject({ type: 'files', complete: true })
    checks = 0
    expect(engine.read(query, libraryContext, () => ++checks >= 10)).toMatchObject({
      cause: 'cancelled',
      complete: false,
    })
    expect(engine.read(query, libraryContext).type).toBe('files')
  } finally {
    engine.close()
    f.close()
  }
})

it('cooperatively cancels inside the real worker engine without releasing its permit or restarting it', async () => {
  const f = filesLibraryFixture()
  f.example()
  const driver = join(f.directory, 'native-cancellation.ts')
  const enginePath = new URL('../src/main/db/files-library-engine.ts', import.meta.url).pathname
  writeFileSync(
    driver,
    `
    import { parentPort, workerData } from 'node:worker_threads'
    import { FilesLibraryEngine } from ${JSON.stringify(enginePath)}
    let flag, first = true
    const engine = new FilesLibraryEngine(workerData.file, Date.now, (sql) => {
      if (first && sql.includes('FROM work_resource')) {
        first = false
        parentPort.postMessage({ type: 'native-reading' })
        Atomics.wait(flag, 0, 0, 500)
      }
    })
    parentPort.postMessage({ type: 'ready' })
    parentPort.on('message', (message) => {
      if (message.type === 'close') {
        engine.close()
        parentPort.close()
        return
      }
      const { id, request, context, cancellation } = message
      flag = new Int32Array(cancellation)
      parentPort.postMessage({ type: 'read', id,
        result: engine.read(request, context, () => Atomics.load(flag, 0) !== 0) })
    })
  `,
  )
  let nativeStarted!: () => void
  const entered = new Promise<void>((resolve) => {
    nativeStarted = resolve
  })
  let exitCode: number | undefined
  const workerErrors: string[] = []
  class ObservedWorker extends EventEmitter implements ReaderWorker {
    constructor(readonly worker: Worker) {
      super()
      worker.on('message', (message: { type: string }) => {
        if (message.type === 'native-reading') nativeStarted()
        else this.emit('message', message)
      })
      worker.on('error', (error) => {
        workerErrors.push(error.message)
        this.emit('error', error)
      })
      worker.on('exit', (code) => {
        exitCode = code
        this.emit('exit', code)
      })
    }
    postMessage: Worker['postMessage'] = (...args) => this.worker.postMessage(...args)
    terminate: Worker['terminate'] = () => this.worker.terminate()
  }
  let starts = 0
  let lifetime: FilesLibraryLifetime | undefined
  try {
    const bundle = await bundleAWorker(driver, f.directory, 'native-cancellation.cjs')
    lifetime = new FilesLibraryLifetime(() => {
      starts++
      return new ObservedWorker(new Worker(bundle, { workerData: { file: f.file } }))
    })
    const first = lifetime.read(query, libraryContext)
    await entered
    const latest = lifetime.read(query, libraryContext)
    expect(starts).toBe(1)
    expect(await first).toMatchObject({ cause: 'cancelled' })
    expect(await latest).toMatchObject({ type: 'files', totalFiles: 16, totalKeeps: 22 })
    expect(starts).toBe(1)
  } finally {
    await lifetime?.close()
    f.close()
  }
  expect(exitCode).toBe(0)
  expect(workerErrors).toEqual([])
})

it('renews the stall timer only for advancing work and still times out when progress stops', async () => {
  vi.useFakeTimers()
  const worker = new FictionalWorker()
  let starts = 0
  const lifetime = new FilesLibraryLifetime(
    () => {
      starts++
      return worker
    },
    Date.now,
    20,
  )
  let readSettled = false
  const read = lifetime.read(query, libraryContext)
  void read.then(() => {
    readSettled = true
  })
  worker.ready()
  const flag = new Int32Array(worker.posted[0]!['cancellation'] as SharedArrayBuffer)
  for (let completed = 1; completed <= 5; completed++) {
    await vi.advanceTimersByTimeAsync(15)
    expect(readSettled).toBe(false)
    expect(Atomics.load(flag, 0)).toBe(0)
    expect(worker.posted).toHaveLength(1)
    expect(starts).toBe(1)
    worker.emit('message', { type: 'progress', id: worker.posted[0]!['id'], completed })
    expect(worker.terminationRequested).toBe(false)
    expect(readSettled).toBe(false)
    expect(Atomics.load(flag, 0)).toBe(0)
    expect(worker.posted).toHaveLength(1)
    expect(starts).toBe(1)
  }
  await vi.advanceTimersByTimeAsync(21)
  expect(worker.terminationRequested).toBe(false)
  expect(worker.posted.at(-1)).toEqual({ type: 'close' })
  expect(
    Atomics.load(new Int32Array(worker.posted[0]!['cancellation'] as SharedArrayBuffer), 0),
  ).toBe(1)
  expect(await read).toMatchObject({ cause: 'worker' })
  const waiting = lifetime.read(query, libraryContext)
  await Promise.resolve()
  expect(worker.posted).toHaveLength(2)
  expect(starts).toBe(1)
  let joined = 0
  const closing = lifetime.close().then(() => {
    joined++
  })
  const repeated = lifetime.close().then(() => {
    joined++
  })
  expect(await waiting).toMatchObject({ cause: 'closed' })
  expect(joined).toBe(0)
  expect(starts).toBe(1)
  expect(worker.terminationRequested).toBe(false)
  worker.exit()
  await Promise.all([closing, repeated])
  expect(joined).toBe(2)
})
