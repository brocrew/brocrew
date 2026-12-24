import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { StartOptions } from '@brobot2/runtime'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { profileHome } from '../src/main/profiles'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { agentFolder, dropUnusedFolder, resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { RuntimeHost } from './helpers/test-host'
import { newConversationGive } from './lib/give-fixture'
import { fixtureLaunches, neutralHostDeps, syntheticProviderHome } from './lib/host-fixture'
import { RecordingSink } from './lib/host-fixture'
import { anOpenGate, ProviderDouble } from './lib/provider-double'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe.each(['claude', 'codex'] as const)('with %s', (provider) => {
  let data: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let started: StartOptions[]
  let whileStarting: (options: StartOptions) => void
  const window = new RecordingSink()

  beforeEach(() => {
    data = mkdtempSync(join(tmpdir(), 'brocrew-own-folder-'))
    db = openDatabase(join(data, 'app.sqlite'))
    applyMigrations(db, migrations)
    store = createSessionStore(db)
    started = []
    whileStarting = () => {}
    const handles: FakeSessionHandle[] = []
    const sessions = new FakeProviderSessions()
    class Watched extends ProviderDouble {
      override async start(options: StartOptions) {
        started.push(options)
        whileStarting(options)
        return super.start(options)
      }
    }
    let ids = 0
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => data),
      createRuntime: (one: Provider) => new Watched(one, handles, sessions, anOpenGate()),
      prepareProviderHome: syntheticProviderHome(() => data),
      ...fixtureLaunches(() => data),
      resolveCwd: (profileId, asked, address) => resolveSessionCwd(data, profileId, asked, address),
      agentFolder: (profileId, cwd) => agentFolder(data, profileId, cwd),
      dropUnusedFolder: (profileId, cwd) => dropUnusedFolder(data, profileId, cwd),
      newSessionId: () => `sess_${String(++ids)}`,
    })
  })
  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(data, { recursive: true, force: true })
  })

  const home = (): string => profileHome(data, 'mira')
  const open = (cwd?: string) =>
    host.createSession(
      { provider, profileId: 'mira', approvalMode: 'auto', ...(cwd ? { cwd } : {}) },
      window,
    )
  const folders = (): string[] => readdirSync(home()).filter((name) => name.startsWith('W'))

  it('starts each in its own, named by the address it has from then on', async () => {
    const first = await open()
    const second = await open()
    for (const made of [first, second]) {
      const label = store.rootOf(made.sessionId)!.label
      expect(made.cwd).toBe(join(home(), label))
      expect(store.find(made.sessionId)?.cwd).toBe(made.cwd)
    }
    expect(second.cwd).not.toBe(first.cwd)
    expect(started.map((one) => one.agentFolder)).toEqual([home(), home()])
  })

  it('starts where a person says, and tells the program of no other folder', async () => {
    const project = join(data, 'project')
    mkdirSync(project)
    expect((await open(project)).cwd).toBe(project)
    expect(started[0]!.agentFolder).toBeUndefined()
    expect(existsSync(home()) ? folders() : []).toEqual([])
  })

  it('names a helper’s by its whole address', async () => {
    const giver = await open()
    await host.close((await open()).sessionId, window)
    const given = await host.giveWork(newConversationGive('mira', 'a job', 'do it'), {
      ownerId: agentCallerId(giver.sessionId),
    })
    if (!given.ok) throw new Error(given.refusal.rail)
    expect(given.label).toMatch(/^W\d+\.\d+$/)
    expect(store.find(given.owner)?.cwd).toBe(join(home(), given.label))
  })

  it('reopens one from before in the profile’s folder, where it was', async () => {
    mkdirSync(home(), { recursive: true })
    const old = await open(home())
    await host.close(old.sessionId, window)
    expect((await host.resumeSession(old.sessionId, window)).cwd).toBe(home())
    expect(folders()).toEqual([])
  })

  it('leaves no empty folder when a start fails, keeps one with something in it, and skips the number', async () => {
    whileStarting = () => {
      throw new Error('it did not start')
    }
    await expect(open()).rejects.toThrow()
    expect(folders()).toEqual([])
    whileStarting = ({ cwd }) => {
      writeFileSync(join(cwd, 'note.txt'), 'words')
      throw new Error('it did not start')
    }
    await expect(open()).rejects.toThrow()
    const [left] = folders()
    expect(readdirSync(join(home(), left!))).toEqual(['note.txt'])
    whileStarting = () => {}
    const made = await open()
    expect(folders().sort()).toEqual([left, store.rootOf(made.sessionId)!.label].sort())
  })

  it('takes an empty folder with a deleted conversation, and never one with something in it', async () => {
    const empty = await open()
    const used = await open()
    writeFileSync(join(used.cwd, 'plan.md'), 'words')
    for (const { sessionId } of [empty, used]) {
      await host.close(sessionId, window)
      expect(await host.deleteConversation(sessionId, ['records'], window)).toMatchObject({
        done: true,
      })
    }
    expect(existsSync(empty.cwd)).toBe(false)
    expect(readdirSync(used.cwd)).toEqual(['plan.md'])
  })
})
