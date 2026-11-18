import { afterEach, expect, it, vi } from 'vitest'
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { FakeRuntime } from '@brobot2/runtime'
import { createSessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { HostInitializationCleanupFailed } from '../src/main/runtime/host-initialization'
import { createSqliteUsageKept } from '../src/main/database/sqlite/workspace/provider-usage'
import { createSqliteSignInChanges } from '../src/main/database/sqlite/workspace/sign-in-changes'
import { NO_USAGE_KEPT } from '../src/main/provider-usage-file'
import { createSqliteWorkspaceBooks } from '../src/main/database/sqlite/workspace/books'
import {
  fixtureDatabase,
  fixtureFolder,
  fixtureHostDeps,
  fixtureHostPaths,
  fixtureProviderConfig,
} from './lib/host-fixture'

const folders: string[] = []
const databases: ReturnType<typeof fixtureDatabase>[] = []
const hosts: RuntimeHost[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.closeAll()))
  for (const database of databases.splice(0)) if (database.open) database.close()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
  vi.restoreAllMocks()
})

function held() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

function fixture() {
  const folder = fixtureFolder('brocrew-host-initialization-')
  folders.push(folder)
  const database = fixtureDatabase(folder)
  databases.push(database)
  const store = createSessionStore(database)
  let id = 0
  const deps = fixtureHostDeps({
    ...fixtureHostPaths(() => folder),
    store,
    createRuntime: (provider) => new FakeRuntime(provider),
    readProviderConfig: fixtureProviderConfig,
    newSessionId: () => `fictional-initialization-${++id}`,
  })
  return { database, store, deps, folder }
}

it('does not run startup repairs or expose a host before the prior admitted effects finish', async () => {
  const f = fixture()
  const prior = held()
  const effects: string[] = []
  const repair = vi.spyOn(f.store, 'clearOrphanBuilds')
  const admitted = f.deps.databaseCompletions.accept(
    () => prior.promise,
    () => {
      effects.push('prior effects')
      return undefined
    },
  )
  let ready = false
  const starting = RuntimeHost.create(f.deps).then((host) => {
    ready = true
    hosts.push(host)
    return host
  })
  try {
    await Promise.resolve()
    expect(repair).not.toHaveBeenCalled()
    expect(ready).toBe(false)
  } finally {
    prior.release()
  }
  await admitted
  await starting
  expect(effects).toEqual(['prior effects'])
  expect(repair).toHaveBeenCalledOnce()
})

it.each(['initialization fails', 'aborted before admission', 'reader close fails'])(
  '%s: joins all seven acquired readers without recording an uninitialized quit',
  async (mode) => {
    const f = fixture()
    const entered = held()
    const closed: string[] = []
    const joins = Array.from({ length: 7 }, held)
    const readers = [
      'memoryKnowledge',
      'limitsReader',
      'workSearchReader',
      'pastWorkSearchReader',
      'windowReader',
      'filesLibraries',
      'teamProfileGraphs',
    ]
    let closing = 0
    for (const [index, name] of readers.entries()) {
      Reflect.set(f.deps, name, {
        observeReads() {},
        close() {
          closing++
          if (closing === readers.length) entered.release()
          return joins[index]!.promise.then(() => {
            closed.push(name)
            if (mode === 'reader close fails' && name === 'windowReader')
              throw new Error('fictional reader did not exit')
          })
        },
      })
    }
    const failure = new Error('fictional startup repair failed')
    vi.spyOn(f.store, 'clearOrphanBuilds').mockImplementation(() => {
      throw failure
    })
    const saveQuit = vi.spyOn(f.store, 'closedByTheQuit')
    const abort = new AbortController()
    if (mode === 'aborted before admission') abort.abort(failure)
    let finished = false
    const starting = RuntimeHost.create(f.deps, abort.signal).catch((error: unknown) => {
      finished = true
      return error
    })
    await entered.promise
    try {
      for (const join of joins.slice(0, -1)) join.release()
      await Promise.resolve()
      await Promise.resolve()
      expect(finished).toBe(false)
      expect(saveQuit).not.toHaveBeenCalled()
      expect(f.database.open).toBe(true)
    } finally {
      for (const join of joins) join.release()
    }
    const result = await starting
    expect(closed).toEqual(readers)
    expect(saveQuit).not.toHaveBeenCalled()
    expect(f.database.open).toBe(true)
    if (mode === 'reader close fails') {
      expect(result).toBeInstanceOf(HostInitializationCleanupFailed)
      expect((result as HostInitializationCleanupFailed).cause).toBe(failure)
    } else expect(result).toBe(failure)
  },
)

it.each(['usage', 'cut turns', 'sign-in changes'] as const)(
  'does not expose a host or run startup repairs before its native %s read settles',
  async (kind) => {
    const f = fixture()
    const {
      usageKept: usage,
      turnsTheAppCut: cuts,
      signInChanges,
    } = createSqliteWorkspaceBooks(f.database, f.folder, f.store, Date.now)
    const seen = [{ window: 'seven_day', first: 1, last: 2 }]
    await usage.write({ ...NO_USAGE_KEPT, seen: { claude: seen, codex: [] } })
    const entered = held()
    const reading = held()
    const repair = vi.spyOn(f.store, 'clearOrphanBuilds')
    let finished = false
    const starting = RuntimeHost.create({
      ...f.deps,
      usageKept:
        kind === 'usage'
          ? {
              ...usage,
              async read() {
                entered.release()
                await reading.promise
                return usage.read()
              },
            }
          : usage,
      ...(kind === 'cut turns'
        ? {
            turnsTheAppCut: {
              ...cuts,
              async read() {
                entered.release()
                await reading.promise
                return cuts.read()
              },
            },
          }
        : {}),
      ...(kind === 'sign-in changes'
        ? {
            signInChanges: {
              ...signInChanges,
              async read() {
                entered.release()
                await reading.promise
                return signInChanges.read()
              },
            },
          }
        : {}),
    }).then(
      (host) => {
        finished = true
        hosts.push(host)
        return host
      },
      (error: unknown) => {
        finished = true
        throw error
      },
    )
    // Observe a rejected construction even while the genuine input read is held.
    void starting.catch(() => {})
    try {
      await entered.promise
      await Promise.resolve()
      expect(finished).toBe(false)
      expect(repair).not.toHaveBeenCalled()
      expect(f.database.open).toBe(true)
    } finally {
      reading.release()
    }
    const host = await starting
    expect(host.usageWindowsSeen().claude).toEqual(seen)
    expect(repair).toHaveBeenCalledOnce()
  },
)

it('joins a native sign-in change acknowledgment before the noting operation returns', async () => {
  const f = fixture()
  const changes = createSqliteSignInChanges(f.database)
  const entered = held()
  const acknowledgment = held()
  const host = await RuntimeHost.create({
    ...f.deps,
    signInChanges: {
      read: () => new Map(),
      async write(packet) {
        await changes.write(packet)
        entered.release()
        await acknowledgment.promise
      },
    },
  })
  hosts.push(host)
  let returned = false
  const pending = Reflect.apply(Reflect.get(host, 'noteASignInChange'), host, [
    'claude',
    Date.now(),
  ])
  assert(pending instanceof Promise, 'sign-in noting must return its actual completion')
  const noting = pending.then((moved: boolean) => {
    returned = true
    return moved
  })
  await entered.promise
  try {
    expect((await changes.read()).has('claude')).toBe(true)
    expect(returned).toBe(false)
  } finally {
    acknowledgment.release()
    await noting
  }
  expect(await noting).toBe(true)
})

it('warns and starts without old usage when the native usage read rejects', async () => {
  const f = fixture()
  const usage = createSqliteUsageKept(f.database)
  const failure = new Error('fictional usage read failed')
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const host = await RuntimeHost.create({
    ...f.deps,
    usageKept: {
      ...usage,
      async read() {
        throw failure
      },
    },
  })
  hosts.push(host)
  expect(host.usageWindowsSeen()).toEqual(NO_USAGE_KEPT.seen)
  expect(warning).toHaveBeenCalledWith(
    'runtime host could not read the kept usage readings: fictional usage read failed',
  )
  expect(f.database.open).toBe(true)
})

it('does not start reader teardown before earlier effects and the final native usage ACK finish', async () => {
  const f = fixture()
  const closed = vi.fn()
  const order: string[] = []
  const usage = createSqliteUsageKept(f.database)
  const saved = held()
  const saving = held()
  f.deps.usageKept = {
    ...usage,
    async write(packet) {
      await usage.write(packet)
      saving.release()
      await saved.promise
      order.push('final usage saved')
    },
  }
  Reflect.set(f.deps, 'filesLibraries', {
    close() {
      closed()
      order.push('reader closed')
      return Promise.resolve()
    },
  })
  const host = await RuntimeHost.create(f.deps)
  hosts.push(host)
  const prior = held()
  const admitted = f.deps.databaseCompletions.accept(
    () => prior.promise,
    () => {
      order.push('prior effects')
      return undefined
    },
  )
  const closing = host.closeAll()
  try {
    expect(host.closing).toBe(true)
    expect(closed).not.toHaveBeenCalled()
    expect(f.database.open).toBe(true)
    prior.release()
    await admitted
    await saving.promise
    expect(closed).not.toHaveBeenCalled()
    expect(f.database.open).toBe(true)
  } finally {
    prior.release()
    saved.release()
    await admitted
    await closing
  }
  expect(order).toEqual(['prior effects', 'final usage saved', 'reader closed'])
  expect(closed).toHaveBeenCalledOnce()
})
