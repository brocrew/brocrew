import { neutralHostDeps } from './lib/host-fixture'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { createAppLifetime } from '../src/main/app-lifetime'
import { closeDatabase } from '../src/main/db/close-database'
import { deferred } from './helpers/quit-open-list-cases'
import { stopFailedStart } from './helpers/stop-failed-start'
import { createMethodChangeStore } from '../src/main/database/sqlite/agents/method-changes'
import { createSavedMethodService } from '../src/main/saved-method-service'
import { stageKnowledgeFile, sweepKnowledgeStages } from '../src/main/runtime/agent-memory'
import { RuntimeHost, type RuntimeEventSink } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand, runtimeCommandSchema } from '../src/main/runtime/ipc'
import type {
  MethodLibrary,
  MethodDeleteSelection,
  MethodChangeResult,
} from '../src/shared/saved-method-library'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const person: RuntimeEventSink = {
  ownerId: 'webContents:1',
  aPersonIsBehindIt: true,
  alive: true,
  send() {},
  sendLiveness() {},
}
const agent: RuntimeEventSink = {
  ownerId: 'agent:wren',
  aPersonIsBehindIt: false,
  alive: true,
  send() {},
  sendLiveness() {},
}
const beforePrepare = vi.fn<() => Promise<void>>()
const changed = vi.fn<(slug: string) => void>()
let root: string
let folder: string
let db: AppDatabase
let changes: ReturnType<typeof createMethodChangeStore>
let store: SessionStore
let host: RuntimeHost
let service: Awaited<ReturnType<typeof createSavedMethodService>>
const read = (kind: string, extra: object = {}, sink = person) => {
  const packet = { kind, profileId: 'lark', ...extra }
  expect(runtimeCommandSchema.safeParse(packet).success, 'the window command is available').toBe(
    true,
  )
  return executeRuntimeCommand(host, sink, packet)
}
async function selection(): Promise<MethodDeleteSelection> {
  const listed = (await read('agentMethods')) as MethodLibrary
  const item = listed.items.find((item) => item.name === 'review.md')!
  return {
    confirmed: true,
    key: item.key,
  }
}
function startShutdown(route: string) {
  const stopped =
    route === 'failed startup'
      ? stopFailedStart(host, new Error('fictional earlier stop failed'))
      : undefined
  const close = vi.fn(() => closeDatabase(db))
  const lifetime = createAppLifetime({
    announceClosing: () => {},
    recordOpenSessions: () => host.recordOpenForQuit(),
    stopArchiveWork: () => host.stopSweeping(),
    closeAllSessions: () => stopped ?? host.closeAll(),
    drainArchiveWork: () => host.drainArchiveWork(),
    closeDatabase: close,
    quit: () => {},
    exit: () => {},
    log: () => {},
    armLastResort: () => {},
    now: Date.now,
  })
  lifetime.beforeQuit({ preventDefault() {} })
  return { close, lifetime }
}

beforeEach(async () => {
  beforePrepare.mockReset()
  changed.mockReset()
  root = mkdtempSync(join(tmpdir(), 'method-window-'))
  db = openDatabase(join(root, 'app.sqlite'))
  applyMigrations(db, migrations)
  store = createSessionStore(db)
  store.createAgentIdentity(
    { slug: 'lark', displayName: null, provider: 'codex' },
    { by: 'a-person' },
  )
  const homes = join(root, 'homes')
  folder = join(homes, 'lark', 'runbooks')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'review.md'), '# Review\nkept text', { mode: 0o600 })
  writeFileSync(
    join(folder, 'index.md'),
    '- Review | During review | verified 2026-10-21 | review.md\n',
  )
  changes = createMethodChangeStore(db)
  service = await createSavedMethodService({
    homesRoot: homes,
    folderOf: (slug) => join(homes, slug, 'runbooks'),
    identities: () => store.agentIdentities(),
    changes,
    changed,
    seams: { beforePrepare },
    now: Date.now,
    stage: stageKnowledgeFile,
    sweep: sweepKnowledgeStages,
  })
  host = new RuntimeHost({
    store,
    ...neutralHostDeps(() => root),
    createRuntime: (provider) => new FakeRuntime(provider),
    prepareProviderHome: () => root,
    providerHomePath: () => root,
    resolveCwd: () => root,
    newSessionId: () => 'ses-wren',
    readProviderConfig: (_provider, home) => ({
      home,
      homeEnv: 'CLAUDE_CONFIG_DIR',
      model: 'm',
      authNote: null,
      files: [],
    }),
    ...{ savedMethods: service },
  })
})
afterEach(async () => {
  await host?.closeAll()
  db?.close()
  rmSync(root, { recursive: true, force: true })
})

describe('saved methods through bounded window commands', () => {
  it.each([
    ['delete', 'normal quit'],
    ['delete', 'failed startup'],
    ['undo', 'normal quit'],
    ['undo', 'failed startup'],
  ] as const)(
    'settles an accepted %s before closing its database on %s',
    async (operation, route) => {
      const selected = await selection()
      const deleting = operation === 'delete'
      const command = deleting ? 'removeAgentMethod' : 'undoAgentMethod'
      let payload: { selection: MethodDeleteSelection } | { changeId: string } = {
        selection: selected,
      }
      if (!deleting) {
        const removed = (await read('removeAgentMethod', payload)) as MethodChangeResult
        if (!removed.ok) throw new Error(removed.reason)
        payload = { changeId: removed.change.id }
      }
      const id = store.agentIdentities().find((one) => one.slug === 'lark')!.id
      const publications: string[] = []
      changed.mockImplementation(() => {
        publications.push(changes.list(id, 0, 1)[0]!.outcome)
      })
      const preparing = deferred()
      const release = deferred()
      beforePrepare.mockImplementationOnce(() => {
        preparing.resolve()
        return release.promise
      })
      const result = read(command, payload, agent)
      await Promise.race([preparing.promise, result])
      const method = join(folder, 'review.md')
      const { close, lifetime } = startShutdown(route)
      try {
        await new Promise<void>((done) => setImmediate(done))
        expect(close).not.toHaveBeenCalled()
        expect(publications).toEqual(['pending'])
        expect(existsSync(method)).toBe(deleting)
        await expect(read(command, payload, agent)).rejects.toThrow(/shutting down/)
      } finally {
        release.resolve()
        await lifetime.shuttingDown
      }
      const by = { who: 'an-agent', agent: 'wren' }
      expect(await result).toMatchObject({
        ok: true,
        change: { operation, by, outcome: 'done', settlement: { by } },
      })
      expect(publications).toEqual(['pending', 'done'])
      expect(close).toHaveBeenCalledOnce()
      expect(db.open).toBe(false)
      expect(existsSync(method)).toBe(!deleting)
      const index = readFileSync(join(folder, 'index.md'), 'utf8')
      if (deleting) expect(index).not.toContain('review.md')
      else {
        expect(index).toContain('review.md')
        expect(readFileSync(method, 'utf8')).toBe('# Review\nkept text')
        // Windows keeps no POSIX permission bits; Node reports 0666 there.
        if (process.platform !== 'win32') expect(statSync(method).mode & 0o777).toBe(0o600)
      }
    },
  )
  it('reads a page and the selected body without accepting a file path', async () => {
    const listed = (await read('agentMethods', { offset: 0, limit: 1 })) as MethodLibrary
    expect(listed.items).toHaveLength(1)
    expect(listed.nextOffset).toBe(1)
    const selected = await selection()
    expect(await read('agentMethodBody', { key: selected.key })).toMatchObject({
      ok: true,
      text: '# Review\nkept text',
    })
    expect(await read('agentMethodBody', { key: '../review.md' })).toEqual({
      ok: false,
      problem: 'missing',
    })
  })
  it('keeps main method reads gated before reaching the service', async () => {
    for (const [kind, extra] of [
      ['agentMethods', {}],
      ['agentMethodBody', { key: 'method:review.md' }],
      ['agentMethodChanges', {}],
    ] as const) {
      expect(runtimeCommandSchema.safeParse({ kind, profileId: 'lark', ...extra }).success).toBe(
        true,
      )
      await expect(read(kind, extra, agent)).rejects.toThrow(/person/)
    }
    expect(existsSync(join(folder, 'review.md'))).toBe(true)
    expect(service.history('lark')).toMatchObject({ ok: true, changes: [] })
  })
  it('uses the window to select while the colleague reversibly edits with its caller recorded', async () => {
    const listed = (await read('agentMethods')) as MethodLibrary
    expect(listed.items.map((item) => item.name)).toContain('review.md')
    const selected = await selection()
    expect(await read('agentMethodBody', { key: selected.key })).toMatchObject({
      ok: true,
      text: '# Review\nkept text',
    })
    expect(await read('agentMethodChanges')).toMatchObject({ ok: true, changes: [] })
    expect(
      await read('removeAgentMethod', { selection: { ...selected, confirmed: false } }, agent),
    ).toMatchObject({ reason: 'confirmation-required' })
    const removed = (await read('removeAgentMethod', { selection: selected }, agent)) as {
      ok: boolean
      change: { id: string; by: unknown }
    }
    expect(removed).toMatchObject({ ok: true, change: { by: { who: 'an-agent', agent: 'wren' } } })
    expect(existsSync(join(folder, 'review.md'))).toBe(false)
    expect(await read('undoAgentMethod', { changeId: removed.change.id }, agent)).toMatchObject({
      ok: true,
      change: { by: { who: 'an-agent', agent: 'wren' } },
    })
    expect(readFileSync(join(folder, 'review.md'), 'utf8')).toBe('# Review\nkept text')
    expect(await read('checkInterruptedAgentMethods', { confirmed: true }, agent)).toMatchObject({
      reason: 'no-interrupted-change',
    })
  })
  it('requires confirmation and records a reversible named change', async () => {
    const selected = await selection()
    expect(
      await read('removeAgentMethod', { selection: { ...selected, confirmed: false } }),
    ).toMatchObject({ ok: false })
    const removed = (await read('removeAgentMethod', { selection: selected })) as {
      ok: boolean
      change: { id: string }
    }
    expect(removed.ok).toBe(true)
    expect(existsSync(join(folder, 'review.md'))).toBe(false)
    expect(await read('agentMethodChanges')).toMatchObject({
      ok: true,
      changes: [{ id: removed.change.id, by: { who: 'a-person' }, canUndo: true }],
    })
    expect(JSON.stringify(await read('agentMethodChanges'))).not.toMatch(
      /base64|textBefore|kept text/,
    )
    expect(await read('undoAgentMethod', { changeId: removed.change.id })).toMatchObject({
      ok: true,
    })
    expect(readFileSync(join(folder, 'review.md'), 'utf8')).toBe('# Review\nkept text')
  })
  it('keeps primary confirmation on interruption checks', async () => {
    expect(await read('checkInterruptedAgentMethods', { confirmed: false })).toMatchObject({
      ok: false,
      reason: 'confirmation-required',
    })
  })
  it('bounds every window field and refuses caller-supplied filesystem authority', () => {
    for (const packet of [
      { kind: 'agentMethods', offset: -1 },
      { kind: 'agentMethods', limit: 101 },
      { kind: 'agentMethodChanges', offset: 1_000_001 },
      { kind: 'agentMethodBody', key: 'x'.repeat(1025) },
      { kind: 'undoAgentMethod', changeId: '' },
      { kind: 'checkInterruptedAgentMethods' },
      { kind: 'agentMethodBody', key: 'method:review.md', path: '/outside.md' },
    ])
      expect(
        runtimeCommandSchema.safeParse({ profileId: 'lark', ...packet }).success,
        JSON.stringify(packet),
      ).toBe(false)
  })
  it('keeps the host read refusal and real mutation confirmation without IPC', async () => {
    const list = Reflect.get(host, 'agentMethods') as (...args: unknown[]) => unknown
    const remove = Reflect.get(host, 'removeAgentMethod') as (...args: unknown[]) => unknown
    expect(list).toBeTypeOf('function')
    expect(remove).toBeTypeOf('function')
    expect(list.call(host, 'lark', 0, 50, agent)).toBeNull()
    expect(
      (list.call(host, 'lark', 0, 50, person) as MethodLibrary).items.map((item) => item.name),
    ).toContain('review.md')
    expect(await remove.call(host, 'lark', { confirmed: false }, agent)).toMatchObject({
      ok: false,
      reason: 'confirmation-required',
    })
  })
})
