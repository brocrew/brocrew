import { afterEach, expect, it, vi } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime'
import { createSessionStore } from '../src/main/db/session-store'
import { composeSqliteHostDatabase } from '../src/main/database/sqlite/host-composition'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { ProviderDouble } from './lib/provider-double'
import {
  closeHostFixture,
  fixtureDatabase,
  fixtureFolder,
  fixtureHostPaths,
  fixtureProviderConfig,
  RecordingSink,
} from './lib/host-fixture'

let host: RuntimeHost
let database: ReturnType<typeof fixtureDatabase>
let root: string
afterEach(async () => {
  if (database?.open && host) await closeHostFixture(host, database, root)
  vi.restoreAllMocks()
})

it.each(['frame', 'setup-reset'] as const)(
  'reports a separate failed command immediately while a committed usage acknowledgment is held, then attempts the next command (%s)',
  async (save) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    root = fixtureFolder('brocrew-d4-usage-frame-')
    database = fixtureDatabase(root)
    const store = createSessionStore(database)
    const newSessionId = () => 'fictional-session'
    const hostDatabase = await composeSqliteHostDatabase(
      database,
      store,
      root,
      Date.now,
      {
        startEventRetention() {
          throw new Error('this database-d4-usage-failure-frame fixture does not start retention')
        },
        drainReaders: () => host.closeAll(),
      },
      newSessionId,
    )
    const handles: FakeSessionHandle[] = []
    const sessions = new FakeProviderSessions()
    let entered!: () => void
    let release!: () => void
    const accepted = new Promise<void>((resolve) => {
      entered = resolve
    })
    const acknowledgment = new Promise<void>((resolve) => {
      release = resolve
    })
    let seedWritten!: () => void
    const seeded = new Promise<void>((resolve) => {
      seedWritten = resolve
    })
    const sink = new RecordingSink('fictional-window')
    host = await RuntimeHost.create({
      ...fixtureHostPaths(() => root),
      ...hostDatabase,
      store,
      databaseCompletions: hostDatabase.completions,
      createRuntime: (provider) => new ProviderDouble(provider, handles, sessions),
      newSessionId,
      readProviderConfig: fixtureProviderConfig,
      usageKept: {
        read: () => hostDatabase.workspace.usageKept.read(),
        async write(packet) {
          await hostDatabase.workspace.usageKept.write(packet)
          seedWritten()
          if (save === 'frame' || packet.readings.claude.length === 0) {
            entered()
            await acknowledgment
          }
        },
      },
    })
    const created = await host.createSession({ provider: 'claude', profileId: 'fern' }, sink)
    handles
      .at(-1)!
      .simulateProviderUsage([{ window: 'seven_day', usedPercent: 11, resetsAt: null }])
    let setupReturned = false
    let setup: Promise<void> | undefined
    if (save === 'setup-reset') {
      await seeded
      await hostDatabase.completions.drain()
      setup = (async () => {
        await host.providerSetupCompleted('claude')
        setupReturned = true
      })()
    }
    await accepted
    let followingCompleted = false
    const following = hostDatabase.completions.accept(
      async () => {
        followingCompleted = true
      },
      () => undefined,
    )
    try {
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(followingCompleted).toBe(false)
      if (save === 'setup-reset') expect(setupReturned).toBe(false)
      database.exec(`CREATE TRIGGER reject_command BEFORE INSERT ON events
      WHEN NEW.type = 'user_command'
      BEGIN SELECT RAISE(ABORT, 'fictional command write failed'); END`)
      await expect(
        Promise.resolve().then(() => host.noteUserCommand(created.sessionId, 'closed', sink)),
      ).rejects.toThrow('could not save')
      const shown = sink.messages.filter((message) => message.event.type === 'error')
      expect(shown).toHaveLength(1)
      expect(shown[0]).toMatchObject({
        sessionId: created.sessionId,
        event: { type: 'error', fatal: false, message: expect.stringContaining('could not save') },
      })
      expect(
        database.prepare("SELECT count(*) AS n FROM events WHERE type = 'user_command'").get(),
      ).toEqual({ n: 0 })
      database.exec('DROP TRIGGER reject_command')
      await host.noteUserCommand(created.sessionId, 'closed', sink)
      expect(
        database.prepare("SELECT count(*) AS n FROM events WHERE type = 'user_command'").get(),
      ).toEqual({ n: 1 })
      expect(host.sessionIds).toContain(created.sessionId)
    } finally {
      release()
      await following
      await setup
    }
    expect(followingCompleted).toBe(true)
    if (save === 'setup-reset') expect(setupReturned).toBe(true)
  },
)
