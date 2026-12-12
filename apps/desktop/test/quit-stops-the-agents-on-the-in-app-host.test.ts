import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentRuntime, SessionHandle } from '@brobot2/runtime'
import { createRemoteRuntime, turnOperations } from '@brobot2/runtime/remote'
import { FakeProcessExit, FakeRuntime } from '@brobot2/runtime/testing'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RecordingSink, numberedFixtureHostPaths } from './lib/host-fixture'
import { RuntimeHost } from './helpers/test-host'

// A fictional Codex agent on the agent host inside the app; no program is started.
const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

let dir: string
let db: AppDatabase
let store: SessionStore
let exit: FakeProcessExit
let closes: (string | undefined)[]
let warnings: string[]
let realWarn: typeof console.warn

/** The app's end of an in-memory link to a host on its own machine, as the providers build it. */
function onTheAppsHost(provider: 'codex'): AgentRuntime {
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const real = new FakeRuntime(provider, { exit })
  turnOperations({
    runtimeFor: () => ({
      provider,
      listModels: (context) => real.listModels(context),
      resume: (ref, options) => real.resume(ref, options),
      start: async (options) => {
        const handle: SessionHandle = await real.start(options)
        const close = handle.close.bind(handle)
        handle.close = async (reason) => {
          closes.push(reason)
          await close(reason)
        }
        return handle
      },
    }),
    onTheAppsMachine: true,
  }).bind(new RemoteLink(toHost, toApp))
  return createRemoteRuntime(provider, new RemoteLink(toApp, toHost), { onTheAppsMachine: true })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brocrew-in-app-host-quit-'))
  db = openDatabase(join(dir, 'brobot2.sqlite'))
  applyMigrations(db, migrationsFolder)
  store = createSessionStore(db)
  exit = new FakeProcessExit()
  closes = []
  warnings = []
  realWarn = console.warn
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
})

afterEach(() => {
  console.warn = realWarn
  exit.confirm()
  if (db.open) db.close()
  rmSync(dir, { recursive: true, force: true })
})

it("the app's quit closes its agent on the in-app host and waits until its program exits", async () => {
  const host = new RuntimeHost({
    store,
    ...numberedFixtureHostPaths(() => dir, Date.now),
    createRuntime: () => onTheAppsHost('codex'),
    closeDrainTimeoutMs: 5_000,
  })
  await host.createSession({ provider: 'codex', cwd: dir }, new RecordingSink('owner:1', false))

  void host.recordOpenForQuit()
  let quit = false
  const closing = host.closeAll().then(() => {
    quit = true
  })
  await vi.waitFor(() => expect(closes).toEqual(['app-quit']))
  // The host closed its session as the app's quit asked, and the quit waits for the program.
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(quit).toBe(false)

  exit.confirm()
  await closing
  expect(host.sessionIds).toEqual([])
  expect(warnings.join('\n')).not.toContain('did not confirm it stopped')
})
