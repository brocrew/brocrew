import { expect, it, vi } from 'vitest'
import { Worker } from 'node:worker_threads'
import {
  FilesLibraryWindows,
  filesLibraryRevision,
} from '../src/main/database/files-library-windows'
import { eventTrimWriter } from '../src/main/db/event-retention'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { FilesLibraryLifetime } from '../src/main/db/files-library-reader'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { aLibraryHost, filesLibraryFixture, workspaceQuery } from './helpers/files-library-fixture'
import {
  filesLibraryResult,
  libraryUnavailable,
  type FilesLibraryReader,
} from '../src/shared/files-library'
import { createSessionStore } from '../src/main/db/session-store'

const sink = {
  ownerId: 'fictional-window',
  aPersonIsBehindIt: true,
  alive: true,
  send() {},
  sendLiveness() {},
}
it('validates library requests before dispatch and gives the renderer no database/SQL/giver authority', async () => {
  const read = vi.fn(async () => libraryUnavailable('worker'))
  const host = { filesLibraryForWindow: read } as unknown as RuntimeHost
  const request = { operation: 'query', query: workspaceQuery }
  for (const command of [
    { kind: 'filesLibrary', request, path: '/fictional' },
    { kind: 'filesLibrary', request: { ...request, size: 101 } },
    { kind: 'filesLibrary', request: { ...request, query: { ...workspaceQuery, givers: ['a'] } } },
    { kind: 'filesLibrary', request: { ...request, sql: 'SELECT 1' } },
  ])
    await expect(executeRuntimeCommand(host, sink, command)).rejects.toThrow()
  expect(read).not.toHaveBeenCalled()
  expect(await executeRuntimeCommand(host, sink, { kind: 'filesLibrary', request })).toMatchObject({
    cause: 'worker',
  })
  expect(read).toHaveBeenCalledWith(request, sink)
})

it('takes the command through a dedicated real worker with no main-thread legacy file/ledger fallback', async () => {
  const f = filesLibraryFixture()
  f.example()
  const bundled = await bundleAWorker(
    'src/main/db/files-library.worker.ts',
    f.directory,
    'library-ipc.cjs',
  )
  const forbidden = vi.fn(() => {
    throw new Error('main-thread file fold')
  })
  const mainReads: string[] = []
  const counted = new Proxy(f.db, {
    get(target, key) {
      if (key === 'prepare')
        return (sql: string) => {
          const statement = target.prepare(sql)
          const traced: typeof statement = new Proxy(statement, {
            get(native, method) {
              const operation: unknown = Reflect.get(native, method, native)
              if (typeof operation !== 'function') return operation
              return (...args: unknown[]) => {
                if (method === 'all' || method === 'get' || method === 'iterate')
                  mainReads.push(sql)
                const answer: unknown = Reflect.apply(operation, native, args)
                return answer === native ? traced : answer
              }
            },
          })
          return traced
        }
      const value: unknown = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const measuredStore = createSessionStore(counted)
  mainReads.length = 0
  counted.prepare('SELECT COUNT(*) FROM events').get()
  expect(mainReads).toEqual(['SELECT COUNT(*) FROM events'])
  const libraries = new FilesLibraryWindows(
    () => new FilesLibraryLifetime(() => new Worker(bundled, { workerData: { file: f.file } })),
  )
  let releaseStartup!: () => void
  // Measure the startup reconciler separately after the library requests finish.
  const afterFirstWindowLoad = new Promise<void>((resolve) => {
    releaseStartup = resolve
  })
  const host = aLibraryHost(f.directory, {
    store: { ...measuredStore, filesKept: forbidden, filesKeptTogether: forbidden },
    filesLibraries: libraries,
    filesLibraryRevision: () => '0',
    afterFirstWindowLoad,
  })
  mainReads.length = 0
  try {
    const result = filesLibraryResult.parse(
      await executeRuntimeCommand(host, sink, {
        kind: 'filesLibrary',
        request: { operation: 'query', query: workspaceQuery, size: 1 },
      }),
    )
    expect(result).toMatchObject({ type: 'files', complete: false, totalFiles: 1, totalKeeps: 2 })
    if (result.type !== 'files' || result.next === null) throw new Error('Missing first page')
    const final = filesLibraryResult.parse(
      await executeRuntimeCommand(host, sink, {
        kind: 'filesLibrary',
        request: { operation: 'page', cursor: result.next },
      }),
    )
    expect(final).toMatchObject({
      type: 'files',
      complete: true,
      totalFiles: 16,
      totalKeeps: 22,
      next: null,
    })
    if (final.type !== 'files') throw new Error(JSON.stringify(final))
    const hashes = [...result.files, ...final.files].map((group) => group.file.sha256)
    expect([hashes.length, new Set(hashes).size]).toEqual([16, 16])
    expect(
      await executeRuntimeCommand(host, sink, {
        kind: 'filesLibrary',
        request: {
          operation: 'provenance',
          snapshot: result.snapshot,
          sha256: result.files[0]!.file.sha256,
        },
      }),
    ).toMatchObject({ type: 'provenance' })
    expect(
      await executeRuntimeCommand(host, sink, {
        kind: 'filesLibrary',
        request: { operation: 'tasks', query: '', parent: null },
      }),
    ).toMatchObject({ type: 'tasks', total: 4 })
    const on = await executeRuntimeCommand(host, sink, {
      kind: 'filesLibrary',
      request: {
        operation: 'query',
        query: {
          ...workspaceQuery,
          scope: { type: 'conversationWork', id: 'brobot', includeSubtasks: true },
        },
      },
    })
    expect(on).toMatchObject({ type: 'files', totalFiles: 11, totalKeeps: 15 })
    expect(forbidden).not.toHaveBeenCalled()
    const eventReads = mainReads.filter((sql) => /\bevents\b/iu.test(sql))
    expect(eventReads).toEqual([])
    console.info(
      'FILES_LIBRARY_MAIN_READS',
      JSON.stringify({
        operations: ['workspace', 'page', 'provenance', 'tasks', 'conversationWork'],
        mainStatements: mainReads.length,
        eventStatements: eventReads.length,
        positiveEventReadStatements: 1,
        legacyFolds: forbidden.mock.calls.length,
      }),
    )
    releaseStartup()
    await vi.waitFor(() =>
      expect(mainReads.filter((sql) => /\bevents\b/iu.test(sql)).length).toBeGreaterThan(0),
    )
    console.info(
      'FILES_LIBRARY_STARTUP_CONTROL',
      JSON.stringify({
        eventStatements: mainReads.filter((sql) => /\bevents\b/iu.test(sql)).length,
      }),
    )
    await host.closeFilesLibraryWindow(sink.ownerId)
  } finally {
    await host.closeAll()
    f.close()
  }
})

it.each(['cancelled', 'changed'] as const)(
  'never lets an older %s query retry across the latest window admission',
  async (cause) => {
    const f = filesLibraryFixture()
    let revision = '0'
    const pending: ((value: ReturnType<typeof libraryUnavailable>) => void)[] = []
    const read = vi.fn(
      () => new Promise<ReturnType<typeof libraryUnavailable>>((resolve) => pending.push(resolve)),
    )
    const libraries = new FilesLibraryWindows(() => ({ read, close: async () => {} }))
    const host = aLibraryHost(f.directory, {
      store: f.store,
      filesLibraries: libraries,
      filesLibraryRevision: () => revision,
    })
    try {
      const first = host.filesLibraryForWindow(
        { operation: 'query', query: { ...workspaceQuery, query: 'old' } },
        sink,
      )
      revision = '1'
      const latest = host.filesLibraryForWindow(
        { operation: 'query', query: { ...workspaceQuery, query: 'latest' } },
        sink,
      )
      pending[0]!(libraryUnavailable(cause))
      expect(await first).toMatchObject({ cause: 'cancelled' })
      expect(read).toHaveBeenCalledTimes(2)
      pending[1]!(libraryUnavailable('worker'))
      expect(await latest).toMatchObject({ cause: 'worker' })
      expect(read).toHaveBeenCalledTimes(2)
    } finally {
      await host.closeAll()
      f.close()
    }
  },
)

it('shows a search and a task list as an earlier reading while a writer moves during every read', async () => {
  const f = filesLibraryFixture()
  f.example()
  let writes = 0
  const read = vi.fn(async (...args: Parameters<FilesLibraryReader['read']>) =>
    f.engine.read(...args),
  )
  const host = aLibraryHost(f.directory, {
    store: f.store,
    filesLibraries: new FilesLibraryWindows(() => ({ read, close: async () => {} })),
    filesLibraryRevision: () => String(writes++),
  })
  try {
    expect(
      await host.filesLibraryForWindow(
        { operation: 'query', query: { ...workspaceQuery, query: 'plugin' } },
        sink,
      ),
    ).toMatchObject({ type: 'files', stale: true })
    expect(read).toHaveBeenCalledTimes(2)
    expect(
      await host.filesLibraryForWindow({ operation: 'tasks', query: '', parent: null }, sink),
    ).toMatchObject({ type: 'tasks', stale: true, total: 4 })
    expect(read).toHaveBeenCalledTimes(4)
  } finally {
    await host.closeAll()
    f.close()
  }
})

it('re-reads represented givers when an old conversation is deleted during a Files query', async () => {
  const f = filesLibraryFixture()
  f.owner('old')
  f.owner('replacement')
  f.keep('kept-file', f.store.rootOf('replacement')!.piece, 'a'.repeat(64))
  f.store.append(
    'old',
    f.store.nextOrdinal('old'),
    { type: 'replaced_by', sessionId: 'replacement' },
    Date.now(),
  )
  const read = vi.fn(async (...args: Parameters<FilesLibraryReader['read']>) =>
    f.engine.read(...args),
  )
  const libraries = new FilesLibraryWindows(() => ({ read, close: async () => {} }))
  const host = aLibraryHost(f.directory, {
    store: f.store,
    filesLibraries: libraries,
    filesLibraryRevision: filesLibraryRevision(f.db, () => true),
    afterFirstWindowLoad: new Promise(() => {}),
  })
  const request = {
    operation: 'query',
    query: {
      ...workspaceQuery,
      scope: { type: 'conversationWork', id: 'replacement', includeSubtasks: false },
    },
  } as const
  try {
    expect(host.tookItsPlace('old')).toBe('replacement')
    const current = {
      type: 'files',
      stale: false,
      files: [{ file: { resourceId: 'kept-file' } }],
    }
    read.mockImplementationOnce(async (...args) => {
      const result = f.engine.read(...args)
      expect(result).toMatchObject(current)
      expect(await host.deleteConversation('old', ['records'], sink)).toMatchObject({
        done: true,
        removed: ['records'],
      })
      expect(host.tookItsPlace('old')).toBeNull()
      return result
    })
    const raced = await host.filesLibraryForWindow(request, sink)
    expect(read).toHaveBeenCalledTimes(2)
    expect(await host.filesLibraryForWindow(request, sink)).toMatchObject(current)
    expect(raced).toMatchObject(current)
  } finally {
    await host.closeAll()
    f.close()
  }
})

it('keeps a reading fresh through unrelated writes and marks it stale, and tells windows, when what it reads changes', async () => {
  const f = filesLibraryFixture()
  f.example()
  const say = (event: TranscriptEvent) =>
    f.store.append('jae', f.store.nextOrdinal('jae'), event, Date.now())
  say({ type: 'thinking', phase: 'delta', text: 'fictional old stream' })
  const old = f.db.prepare("SELECT id FROM events WHERE type = 'thinking'").get() as { id: string }
  const trim = eventTrimWriter(f.db)
  let told = 0
  let during = (): void => {}
  const read = vi.fn(async (...args: Parameters<FilesLibraryReader['read']>) => {
    during()
    return f.engine.read(...args)
  })
  const host = aLibraryHost(f.directory, {
    store: f.store,
    filesLibraries: new FilesLibraryWindows(() => ({ read, close: async () => {} })),
    filesLibraryRevision: filesLibraryRevision(
      f.db,
      () => true,
      () => told++,
    ),
  })
  try {
    let trimmed: number | null = null
    const attached = [{ path: '/fictional/notes.md', kind: 'file' as const, outsideCwd: false }]
    during = () => {
      say({ type: 'status', state: 'working' })
      say({ type: 'work_status_set', piece: 't16', line: 'Fictional progress', by: 'jae' })
      say({ type: 'user_turn', text: 'Nothing attached.' })
      say({
        type: 'user_turn',
        text: 'An agent attached this.',
        attribution: 'app_authored',
        relayedFrom: 'ida',
        attachments: attached,
      })
      trimmed ??= trim({
        session: 'jae',
        active: 0,
        ids: [old.id],
        before: Number.MAX_SAFE_INTEGER,
      }).changed
    }
    const first = await host.filesLibraryForWindow(
      { operation: 'query', query: workspaceQuery, size: 5 },
      sink,
    )
    expect(trimmed).toBe(1)
    expect(first).toMatchObject({ type: 'files', stale: false })
    expect(read).toHaveBeenCalledTimes(1)
    if (first.type !== 'files' || first.next === null) throw new Error(JSON.stringify(first))
    expect(
      await host.filesLibraryForWindow({ operation: 'page', cursor: first.next, size: 5 }, sink),
    ).toMatchObject({ type: 'files', stale: false })
    expect(
      await host.filesLibraryForWindow({ operation: 'tasks', query: '', parent: null }, sink),
    ).toMatchObject({ type: 'tasks', stale: false })
    // Nothing a Files reading reads moved, so no window is told it did.
    expect(told).toBe(0)

    let kept = 0
    during = () => f.keep(`fictional-later-${kept++}`, 't16', 'f'.repeat(64))
    expect(
      await host.filesLibraryForWindow({ operation: 'query', query: workspaceQuery }, sink),
    ).toMatchObject({ type: 'files', stale: true })
    expect(told).toBeGreaterThan(0)
    told = 0
    during = () => say({ type: 'user_turn', text: 'My notes.', attachments: attached })
    expect(
      await host.filesLibraryForWindow({ operation: 'query', query: workspaceQuery }, sink),
    ).toMatchObject({ type: 'files', stale: true })
    expect(told).toBeGreaterThan(0)
    told = 0
    during = () =>
      say({ type: 'work_retitled', piece: 't16', title: `Fictional ${kept++}`, by: 'jae' })
    expect(
      await host.filesLibraryForWindow({ operation: 'tasks', query: '', parent: null }, sink),
    ).toMatchObject({ type: 'tasks', stale: true })
    expect(told).toBeGreaterThan(0)
  } finally {
    await host.closeAll()
    f.close()
  }
})

it('owns isolated window lifetimes and disposes only the closed window', async () => {
  const owned: { reader: FilesLibraryReader; close: ReturnType<typeof vi.fn> }[] = []
  const windows = new FilesLibraryWindows(() => {
    const close = vi.fn(async () => {})
    const reader = { read: vi.fn(async () => libraryUnavailable('worker')), close }
    owned.push({ reader, close })
    return reader
  })
  const request = { operation: 'query' as const, query: workspaceQuery }
  await windows.read('a', request, '0')
  await windows.read('b', request, '0')
  expect(owned).toHaveLength(2)
  await windows.closeWindow('a')
  expect(owned[0]!.close).toHaveBeenCalledOnce()
  expect(owned[1]!.close).not.toHaveBeenCalled()
  await windows.read('b', request, '1')
  expect(owned).toHaveLength(2)
  await windows.close()
  expect(owned[1]!.close).toHaveBeenCalledOnce()
  expect(await windows.read('a', request, '2')).toMatchObject({ cause: 'closed' })
})

it("waits for a crashed renderer's owned worker exit before the same window can allocate another", async () => {
  let exit!: () => void
  let starts = 0
  const windows = new FilesLibraryWindows(() => {
    starts++
    return {
      read: async () => libraryUnavailable('worker'),
      close:
        starts === 1
          ? () =>
              new Promise<void>((resolve) => {
                exit = resolve
              })
          : async () => {},
    }
  })
  const request = { operation: 'query' as const, query: workspaceQuery }
  await windows.read('a', request, '0')
  const closed = windows.closeWindow('a')
  const replacement = windows.read('a', request, '1')
  await Promise.resolve()
  expect(starts).toBe(1)
  exit()
  await closed
  await replacement
  expect(starts).toBe(2)
  await windows.close()
})

/**
 * The window keeps a reading's pages, a file's keeps and the task list side by side: at the
 * window's admission, a read of another kind leaves an in-flight read current, and only a read of
 * its own kind, or a newer query over pages, makes it obsolete.
 */
const admissionReads = {
  page: { operation: 'page', cursor: 'fictional-cursor' },
  provenance: { operation: 'provenance', snapshot: 'fictional-snapshot', sha256: 'a'.repeat(64) },
  tasks: { operation: 'tasks', query: '', parent: null },
  query: { operation: 'query', query: workspaceQuery },
} as const

async function withReadsInFlight(
  run: (read: {
    start: (request: (typeof admissionReads)[keyof typeof admissionReads]) => Promise<unknown>
    finish: (index: number) => void
  }) => Promise<void>,
): Promise<void> {
  const f = filesLibraryFixture()
  const pending: ((value: ReturnType<typeof libraryUnavailable>) => void)[] = []
  const read = vi.fn(
    () => new Promise<ReturnType<typeof libraryUnavailable>>((resolve) => pending.push(resolve)),
  )
  const host = aLibraryHost(f.directory, {
    store: f.store,
    filesLibraries: new FilesLibraryWindows(() => ({ read, close: async () => {} })),
    filesLibraryRevision: () => '0',
  })
  let started = 0
  try {
    await run({
      start: async (request) => {
        const answered = host.filesLibraryForWindow(request, sink)
        started += 1
        await vi.waitFor(() => expect(read.mock.calls.length).toBeGreaterThanOrEqual(started))
        return answered
      },
      finish: (index) => pending[index]!(libraryUnavailable('worker')),
    })
  } finally {
    await host.closeAll()
    f.close()
  }
}

it.each(['provenance', 'tasks'] as const)(
  'a %s read does not cancel the page a window is still loading',
  async (other) =>
    withReadsInFlight(async ({ start, finish }) => {
      const page = start(admissionReads.page)
      const second = start(admissionReads[other])
      finish(0)
      finish(1)
      // Neither read was made obsolete by the other: both reach their reader's own answer.
      expect(await page).toMatchObject({ cause: 'worker' })
      expect(await second).toMatchObject({ cause: 'worker' })
    }),
)

it.each([
  ['a newer query', 'page', 'query'],
  ['a newer page', 'page', 'page'],
  ['a newer task list', 'tasks', 'tasks'],
] as const)('%s still cancels the older %s read', async (_name, older, newer) =>
  withReadsInFlight(async ({ start, finish }) => {
    const first = start(admissionReads[older])
    const latest = start(admissionReads[newer])
    finish(0)
    finish(1)
    expect(await first).toMatchObject({ cause: 'cancelled' })
    expect(await latest).toMatchObject({ cause: 'worker' })
  }),
)
