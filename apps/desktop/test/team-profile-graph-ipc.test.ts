import { expect, it, vi } from 'vitest'
import { Worker } from 'node:worker_threads'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand, registerRuntimeIpc } from '../src/main/runtime/ipc'
import type { IpcMainInvokeEvent } from 'electron'
import {
  TeamProfileGraphWindows,
  teamProfileGraphRevision,
} from '../src/main/database/team-profile-graph-windows'
import { TeamProfileGraphEngine } from '../src/main/db/team-profile-graph-engine'
import { eventTrimWriter } from '../src/main/db/event-retention'
import { graphCutoff, graphOracle } from './fixtures/team-profile-graph-oracle'
import { TeamProfileGraphLifetime } from '../src/main/db/team-profile-graph-reader'
import { graphUnavailable } from '../src/shared/team-profile-graph'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'
import { createSessionStore } from '../src/main/db/session-store'
import { graphFixture } from './helpers/team-profile-graph-fixture'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { fictionalGraph } from './fixtures/team-profile-graph-view'

const sink = {
  ownerId: 'fictional-window',
  alive: true,
  aPersonIsBehindIt: true,
  send() {},
  sendLiveness() {},
}
function hostFor(
  f: ReturnType<typeof graphFixture>,
  graphs: TeamProfileGraphWindows,
  revision: () => string | null,
  extra: Partial<ConstructorParameters<typeof RuntimeHost>[0]> = {},
) {
  return new RuntimeHost({
    store: createSessionStore(f.db),
    teamProfileGraphs: graphs,
    teamProfileGraphRevision: revision,
    discoverSessions: NO_DISCOVERY,
    createRuntime: () => new FakeRuntime('codex'),
    resolveCwd: () => f.directory,
    prepareProviderHome: () => f.directory,
    providerHomePath: () => f.directory,
    nativeTranscriptPath: () => null,
    exportDirectory: () => f.directory,
    newSessionId: () => 'fictional-new',
    readProviderConfig: () => ({
      home: f.directory,
      homeEnv: 'CODEX_HOME',
      model: 'fictional',
      authNote: null,
      files: [],
    }),
    ...extra,
  })
}
it.each(['budget', 'worker', 'metadata'] as const)(
  'preserves a %s failure after its worker is drained',
  async (cause) => {
    const f = graphFixture(),
      read = vi.fn(async () => graphUnavailable(cause)),
      close = vi.fn(async () => {})
    const graphs = new TeamProfileGraphWindows(() => ({ read, close }))
    const host = hostFor(f, graphs, () => '0', { afterFirstWindowLoad: new Promise(() => {}) })
    try {
      expect(await host.teamProfileGraphForWindow({ operation: 'snapshot' }, sink)).toMatchObject({
        type: 'unavailable',
        cause,
        complete: false,
      })
      expect(read).toHaveBeenCalledOnce()
      expect(close).toHaveBeenCalledOnce()
    } finally {
      await host.closeAll()
      f.close()
    }
  },
)
it('rejects all caller context and accepts only the strict person-window graph request', async () => {
  const read = vi.fn(async () => graphUnavailable('worker')),
    host = { teamProfileGraphForWindow: read } as unknown as RuntimeHost
  for (const request of [
    { operation: 'snapshot', path: '/fictional' },
    { operation: 'snapshot', owner: 'other' },
    { operation: 'snapshot', sql: 'SELECT 1' },
    { operation: 'snapshot', session: 'other' },
    { operation: 'snapshot', timezone: 'UTC' },
    { operation: 'nodes', snapshot: 'a', size: 101 },
    { operation: 'edges', snapshot: 'a', size: 257 },
    { operation: 'release', workspace: 'other' },
  ])
    await expect(
      executeRuntimeCommand(host, sink, { kind: 'teamProfileGraph', request }),
    ).rejects.toThrow()
  expect(read).not.toHaveBeenCalled()
  await expect(
    executeRuntimeCommand(host, sink, {
      kind: 'teamProfileGraph',
      request: { operation: 'snapshot' },
    }),
  ).resolves.toMatchObject({ cause: 'worker' })
  expect(read).toHaveBeenCalledWith({ operation: 'snapshot' }, sink)
})
it('reads through the real graph worker with no main event fold and marks a concurrent revision stale without retry', async () => {
  const f = graphFixture()
  f.seed()
  const historical = Date.now() - 3600000
  f.db.prepare('UPDATE events SET created_at=?').run(historical)
  f.db.prepare('UPDATE work SET created_at=?').run(historical)
  const bundled = await bundleAWorker(
    'src/main/db/team-profile-graph.worker.ts',
    f.directory,
    'graph-ipc.cjs',
  )
  const mainReads: string[] = []
  const counted = new Proxy(f.db, {
    get(target, key) {
      if (key === 'prepare')
        return (sql: string) => {
          const stmt = target.prepare(sql)
          return new Proxy(stmt, {
            get(native, method) {
              const operation: unknown = Reflect.get(native, method, native)
              if (typeof operation !== 'function') return operation
              return (...args: unknown[]) => {
                if (['all', 'get', 'iterate'].includes(String(method))) mainReads.push(sql)
                return Reflect.apply(operation, native, args)
              }
            },
          })
        }
      const value: unknown = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const store = createSessionStore(counted),
    fold = vi.fn(() => {
      throw new Error('main event fold')
    })
  counted.prepare('SELECT COUNT(*) FROM events').get()
  expect(mainReads.some((s) => s === 'SELECT COUNT(*) FROM events')).toBe(true)
  let starts = 0,
    stamp = 0,
    releaseStartup!: () => void
  const graphs = new TeamProfileGraphWindows((admission, failure) => {
    starts++
    return new TeamProfileGraphLifetime(
      () => new Worker(bundled, { workerData: { file: f.file } }),
      () => performance.now(),
      undefined,
      admission,
      failure,
    )
  })
  const host = hostFor(f, graphs, () => String(stamp++), {
    store: { ...store, events: fold },
    afterFirstWindowLoad: new Promise<void>((r) => {
      releaseStartup = r
    }),
  })
  mainReads.length = 0
  try {
    const result = await host.teamProfileGraphForWindow({ operation: 'snapshot' }, sink)
    expect(result).toMatchObject({ type: 'snapshot', nodeCount: 5, edgeCount: 3, stale: true })
    expect(starts).toBe(1)
    if (result.type !== 'snapshot') throw new Error('Missing graph')
    expect(
      await host.teamProfileGraphForWindow({ operation: 'nodes', snapshot: result.snapshot }, sink),
    ).toMatchObject({ type: 'nodes', nodes: expect.any(Array), stale: true })
    expect(
      await host.teamProfileGraphForWindow({ operation: 'edges', snapshot: result.snapshot }, sink),
    ).toMatchObject({ type: 'edges', edges: expect.any(Array), stale: true })
    expect(mainReads).toEqual([])
    expect(fold).not.toHaveBeenCalled()
    expect(starts).toBe(1)
    console.info(
      'TEAM_GRAPH_MAIN_READS',
      JSON.stringify({
        controlledMainStatements: mainReads.length,
        eventStatements: 0,
        positiveEventFoldObserved: true,
        starts,
      }),
    )
    await host.teamProfileGraphForWindow({ operation: 'release' }, sink)
  } finally {
    releaseStartup()
    await host.closeAll()
    f.close()
  }
})
it('refuses agent, quit and unavailable-metadata reads while release still drains the owned worker', async () => {
  const f = graphFixture(),
    read = vi.fn(async () => fictionalGraph(1).header),
    close = vi.fn(async () => {}),
    graphs = new TeamProfileGraphWindows(() => ({ read, close }))
  let revision: string | null = '0'
  const host = hostFor(f, graphs, () => revision, { afterFirstWindowLoad: new Promise(() => {}) })
  try {
    expect(
      await host.teamProfileGraphForWindow(
        { operation: 'snapshot' },
        { ...sink, aPersonIsBehindIt: false },
      ),
    ).toMatchObject({ cause: 'closed' })
    expect(read).not.toHaveBeenCalled()
    await host.teamProfileGraphForWindow({ operation: 'snapshot' }, sink)
    revision = null
    expect(await host.teamProfileGraphForWindow({ operation: 'snapshot' }, sink)).toMatchObject({
      cause: 'changed',
    })
    expect(await host.teamProfileGraphForWindow({ operation: 'release' }, sink)).toEqual({
      type: 'released',
    })
    expect(close).toHaveBeenCalledOnce()
    await host.closeAll()
    expect(await host.teamProfileGraphForWindow({ operation: 'snapshot' }, sink)).toMatchObject({
      cause: 'closed',
    })
  } finally {
    await host.closeAll()
    f.close()
  }
})

it('keeps a reading fresh through a history trim and marks it stale, and tells windows, when what it reads changes', async () => {
  const f = graphFixture()
  f.seed()
  const store = createSessionStore(f.db)
  const [first] = graphOracle.sessions
  const generation = first!.generation ?? 0
  f.event(first!.id, 'activity', '{}', generation, graphCutoff - 10 * 86_400_000)
  const old = f.db.prepare("SELECT id FROM events WHERE type = 'activity'").get() as { id: string }
  const engine = new TeamProfileGraphEngine(f.file, () => graphCutoff)
  let during = (): void => {}
  let told = 0
  const graphs = new TeamProfileGraphWindows(() => ({
    read: async (request, context) => {
      during()
      return engine.read(request, context)
    },
    close: async () => engine.close(),
  }))
  const host = hostFor(
    f,
    graphs,
    teamProfileGraphRevision(
      f.db,
      () => true,
      () => told++,
    ),
    { store },
  )
  try {
    // Counted from the first reading: making the host writes rows of its own.
    told = 0
    let trimmed: number | null = null
    during = () => {
      trimmed ??= eventTrimWriter(f.db)({
        session: first!.id,
        active: generation,
        ids: [old.id],
        before: Number.MAX_SAFE_INTEGER,
      }).changed
    }
    const fresh = await host.teamProfileGraphForWindow({ operation: 'snapshot' }, sink)
    expect(trimmed).toBe(1)
    expect(fresh).toMatchObject({ type: 'snapshot', stale: false })
    if (fresh.type !== 'snapshot') throw new Error(JSON.stringify(fresh))
    expect(
      await host.teamProfileGraphForWindow({ operation: 'nodes', snapshot: fresh.snapshot }, sink),
    ).toMatchObject({ type: 'nodes', stale: false })
    // A trim moves nothing the graph reads, so no window is told it did.
    expect(told).toBe(0)

    // A status row moves the conversation's status and last update, which the graph shows.
    during = () =>
      store.append(
        first!.id,
        store.nextOrdinal(first!.id),
        { type: 'status', state: 'working' },
        graphCutoff - 1,
      )
    expect(await host.teamProfileGraphForWindow({ operation: 'snapshot' }, sink)).toMatchObject({
      type: 'snapshot',
      stale: true,
    })
    expect(told).toBeGreaterThan(0)
  } finally {
    await host.closeAll()
    f.close()
  }
})

it('window closure cancels an in-flight reading through admission without consulting delivery liveness', async () => {
  const f = graphFixture()
  let finish!: (result: ReturnType<typeof fictionalGraph>['header']) => void
  const read = vi.fn(
    () =>
      new Promise<ReturnType<typeof fictionalGraph>['header']>((resolve) => {
        finish = resolve
      }),
  )
  const graphs = new TeamProfileGraphWindows(() => ({
    read,
    close: async () => {
      finish(fictionalGraph(1).header)
    },
  }))
  const host = hostFor(f, graphs, () => '0', { afterFirstWindowLoad: new Promise(() => {}) })
  const delivery = {
    ...sink,
    get alive(): boolean {
      throw new Error('delivery liveness cannot gate a graph read')
    },
  }
  try {
    const pending = host.teamProfileGraphForWindow({ operation: 'snapshot' }, delivery)
    expect(read).toHaveBeenCalledOnce()
    await host.closeTeamProfileGraphWindow(sink.ownerId)
    expect(await pending).toMatchObject({ type: 'unavailable', cause: 'cancelled' })
  } finally {
    await host.closeAll()
    f.close()
  }
})

it('refuses a native graph command from a destroyed sender before allocating its sink or reopening its worker', async () => {
  const f = graphFixture()
  const read = vi.fn(async () => fictionalGraph(1).header)
  const start = vi.fn(() => ({ read, close: async () => {} }))
  const graphs = new TeamProfileGraphWindows(start)
  const host = hostFor(f, graphs, () => '0', { afterFirstWindowLoad: new Promise(() => {}) })
  const sinkFor = vi.fn(() => sink)
  let destroyed = true
  let invoke!: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
  registerRuntimeIpc({
    host,
    sinkFor,
    ipc: {
      handle: (_channel, listener) => {
        invoke = listener
      },
    },
  })
  const event = { sender: { isDestroyed: () => destroyed } } as unknown as IpcMainInvokeEvent
  const request = { kind: 'teamProfileGraph', request: { operation: 'snapshot' } }
  try {
    await expect(invoke(event, request)).rejects.toThrow('Window closed.')
    expect(sinkFor).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    destroyed = false
    await expect(invoke(event, request)).resolves.toMatchObject({ type: 'snapshot' })
    expect(read).toHaveBeenCalledOnce()
    destroyed = true
    await host.closeTeamProfileGraphWindow(sink.ownerId)
    await expect(invoke(event, request)).rejects.toThrow('Window closed.')
    expect(start).toHaveBeenCalledOnce()
    expect(sinkFor).toHaveBeenCalledOnce()
  } finally {
    await host.closeAll()
    f.close()
  }
})
