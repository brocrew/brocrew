import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  FakeProviderSessions,
  FakeRuntime,
  type StartOptions,
  type ResumeOptions,
  type SessionRef,
} from '@brobot2/runtime'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { RuntimeHost, type RuntimeEventSink } from '../src/main/runtime/runtime-host'
import { fixtureHostPaths, fixtureProviderConfig } from './lib/host-fixture'

let database: AppDatabase
let root: string
let host: RuntimeHost
const sink: RuntimeEventSink = {
  ownerId: 'fictional-window',
  aPersonIsBehindIt: true,
  alive: true,
  send: () => {},
  sendLiveness: () => {},
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
afterEach(async () => {
  await host?.closeAll()
  if (database?.open) database.close()
  if (root) rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})
async function fixture() {
  root = mkdtempSync(join(tmpdir(), 'brocrew-d4-skill-handover-'))
  database = openDatabase(':memory:')
  applyMigrations(database, join(__dirname, '../src/main/db/migrations'))
  const store = createSessionStore(database)
  const newSessionId = () => 'fictional-session'
  const hostDatabase = await composeSqliteHostDatabase(
    database,
    store,
    root,
    Date.now,
    {
      startEventRetention() {
        throw new Error('this database-d4-skill-handover fixture does not start retention')
      },
      drainReaders: () => host.closeAll(),
    },
    newSessionId,
  )
  const sessions = new FakeProviderSessions()
  const gate = deferred<boolean>()
  const checking = deferred<void>()
  const closed = vi.fn()
  let gated = false
  let started = false
  class ObservedRuntime extends FakeRuntime {
    override async start(options: StartOptions) {
      const handle = await super.start(options)
      const close = handle.close.bind(handle)
      handle.close = async () => {
        closed()
        await close()
      }
      if (gated) started = true
      return handle
    }
    override async resume(ref: SessionRef, options: ResumeOptions) {
      const handle = await super.resume(ref, options)
      const close = handle.close.bind(handle)
      handle.close = async () => {
        closed()
        await close()
      }
      if (gated) started = true
      return handle
    }
  }
  host = await RuntimeHost.create({
    ...fixtureHostPaths(() => root),
    ...hostDatabase,
    store,
    databaseCompletions: hostDatabase.completions,
    createRuntime: (provider) => new ObservedRuntime(provider, { sessions }),
    newSessionId,
    readProviderConfig: fixtureProviderConfig,
    prepareBuiltInSkills: async () => ({
      context: { root: join(root, 'skills'), skills: [] },
      reminder: '',
      version: 'v23',
      isCurrent: () => {
        if (!gated || !started) return true
        checking.resolve()
        return gate.promise
      },
    }),
  })
  return {
    gate,
    checking,
    closed,
    hold: () => {
      gated = true
      started = false
      closed.mockClear()
    },
  }
}

for (const opening of ['fresh', 'resume'] as const) {
  for (const outcome of ['stale', 'failed'] as const) {
    it(`${opening}: joins the final skill reading and returns the provider handle on ${outcome}`, async () => {
      const f = await fixture()
      if (opening === 'resume') {
        await host.createSession({ provider: 'claude', profileId: 'fern' }, sink)
        await host.close('fictional-session', sink)
      }
      f.hold()
      const pending =
        opening === 'fresh'
          ? host.createSession({ provider: 'claude', profileId: 'fern' }, sink)
          : host.resumeSession('fictional-session', sink)
      const result = pending.then(
        () => ({ accepted: true }),
        (error: unknown) => ({ accepted: false, error }),
      )
      let settled = false
      void result.then(() => {
        settled = true
      })
      try {
        await Promise.race([
          f.checking.promise,
          result.then(() => {
            throw new Error('launch settled before its final skill reading')
          }),
        ])
        expect(settled).toBe(false)
        expect(f.closed).not.toHaveBeenCalled()
        if (outcome === 'stale') f.gate.resolve(false)
        else f.gate.reject(new Error('fictional final skill reading failed'))
        expect((await result).accepted).toBe(false)
        expect(f.closed).toHaveBeenCalledOnce()
      } finally {
        f.gate.resolve(false)
        await result
      }
    })
  }
}

for (const opening of ['fresh', 'resume'] as const) {
  for (const closingKind of ['conversation', 'host'] as const)
    it(`${opening}: ${closingKind} close during final skill lookup returns the handle without registering it`, async () => {
      const f = await fixture()
      if (opening === 'resume') {
        await host.createSession({ provider: 'claude', profileId: 'fern' }, sink)
        await host.close('fictional-session', sink)
      }
      f.hold()
      const pending =
        opening === 'fresh'
          ? host.createSession({ provider: 'claude', profileId: 'fern' }, sink)
          : host.resumeSession('fictional-session', sink)
      const result = pending.then(
        () => ({ accepted: true }),
        (error: unknown) => ({ accepted: false, error }),
      )
      let closing: Promise<void> | undefined
      try {
        await Promise.race([
          f.checking.promise,
          result.then(() => {
            throw new Error('launch settled before its final skill reading')
          }),
        ])
        closing = closingKind === 'host' ? host.closeAll() : host.close('fictional-session', sink)
        expect(f.closed).not.toHaveBeenCalled()
        f.gate.resolve(true)
        expect((await result).accepted).toBe(false)
        await closing
        expect(f.closed).toHaveBeenCalledOnce()
        expect(host.sessionIds).not.toContain('fictional-session')
      } finally {
        f.gate.resolve(true)
        await Promise.allSettled([result, ...(closing === undefined ? [] : [closing])])
      }
    })
}
