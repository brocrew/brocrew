import { afterEach, expect, it, vi } from 'vitest'
import { rmSync } from 'node:fs'
import { FakeRuntime } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { NULL_SESSION_STORE, createSessionStore } from '../src/main/db/session-store'
import {
  NO_PROFILE_EXECUTION,
  readProfileExecutionIn,
  writeProfileExecution,
} from '../src/main/profile-execution-file'
import { NO_CUTS_KEPT, turnsTheAppCutIn } from '../src/main/turns-the-app-cut-file'
import { NO_ATTEMPTS_KEPT } from '../src/main/schedule-attempts-file'
import { NO_USAGE_KEPT } from '../src/main/provider-usage-file'
import type {
  KeptCuts,
  KeptProfileExecution,
  KeptAttempts,
  KeptUsage,
} from '../src/main/database/workspace'
import { createSqliteWorkspaceBooks } from '../src/main/database/sqlite/workspace/books'
import {
  workspaceBooksForFixture,
  sqliteWorkspaceBooksForFixture,
  type WorkspaceFixturePorts,
} from './lib/workspace-fixture'
import {
  fixtureDatabase,
  fixtureFolder,
  fixtureHostDeps,
  fixtureHostPaths,
  fixtureProviderConfig,
} from './lib/host-fixture'

afterEach(() => vi.restoreAllMocks())

function fictional() {
  const store = { ...NULL_SESSION_STORE }
  const now = () => 123
  let cuts: KeptCuts = structuredClone(NO_CUTS_KEPT)
  let profiles: KeptProfileExecution = structuredClone(NO_PROFILE_EXECUTION)
  let attempts: KeptAttempts = structuredClone(NO_ATTEMPTS_KEPT)
  let usage: KeptUsage = structuredClone(NO_USAGE_KEPT)
  let changed = new Map<Provider, number>()
  const archived = new Map<string, number>()
  const fails = { cuts: false, profiles: false }
  const outsideScope = async (): Promise<never> => {
    throw new Error('outside this explicit fixture')
  }
  const ports: WorkspaceFixturePorts = {
    archived: {
      async read() {
        return new Map(archived)
      },
      async add(ids, at) {
        for (const id of ids) archived.set(id, at)
      },
      async remove(ids) {
        for (const id of ids) archived.delete(id)
      },
    },
    usageKept: {
      async read() {
        return structuredClone(usage)
      },
      async write(next) {
        usage = structuredClone(next)
      },
    },
    signInChanges: {
      async read() {
        return new Map(changed)
      },
      async write(next) {
        changed = new Map(next)
      },
    },
    profileExecution: {
      read: () => ({ readable: true, kept: structuredClone(profiles) }),
      write(next) {
        if (fails.profiles) throw new Error('fictional profile write failed')
        profiles = structuredClone(next)
      },
    },
    turnsTheAppCut: {
      read: () => structuredClone(cuts),
      write(next) {
        if (fails.cuts) throw new Error('fictional cut write failed')
        cuts = structuredClone(next)
      },
    },
    scheduleAttempts: {
      read: () => structuredClone(attempts),
      write(next) {
        attempts = structuredClone(next)
      },
    },
    draftWriter: { write: outsideScope, expectQuitSaves: outsideScope, quitSaves: outsideScope },
    connections: { list: outsideScope, resolve: outsideScope },
    recordQuitOpen: outsideScope,
    savedDraftsBook: outsideScope,
    legacyPersonalSkillsPage: outsideScope,
  }
  const workspace = workspaceBooksForFixture(store, now, ports)
  const input = {
    ...fixtureHostPaths(() => '/fictional/workspace-unit'),
    store,
    now,
    workspace,
    createRuntime: (provider: Provider) => new FakeRuntime(provider),
    readProviderConfig: fixtureProviderConfig,
    newSessionId: () => 'fictional-conversation',
  }
  return { store, now, ports, workspace, input, fails, diskCuts: () => cuts }
}

it('shares the profile owner with cut judgment and preserves explicit backend failures without SQLite', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const f = fictional()
  await f.workspace.profileExecution.hydrate(true)
  await f.workspace.turnsTheAppCut.hydrate(f.now())
  await f.workspace.profileExecution.write({
    profiles: {
      fern: { kind: 'service', identityCreatedAt: 1, serviceConversation: 'conversation' },
    },
  })
  const cut = await f.workspace.turnsTheAppCut.recordProgramCut({
    conversation: 'conversation',
    turn: 'turn',
    generation: 1,
    provider: 'claude',
    profile: 'fern',
    expected: 'known',
    aPersonStartedIt: true,
    aContinuation: false,
    blocked: false,
    piecesItNamed: [],
  })
  expect(cut?.record.state).toEqual({ ended: 'a-service' })
  expect(cut?.record.cutAt).toBe(f.now())
  const before = await f.workspace.profileExecution.snapshot()
  f.fails.profiles = true
  await expect(f.workspace.profileExecution.setServicesOn(false)).rejects.toThrow(
    'fictional profile write failed',
  )
  expect(await f.workspace.profileExecution.snapshot()).toEqual(before)
  const life = { since: 1, identity: 'known', generation: 1, launched: 0 }
  expect(await f.workspace.turnsTheAppCut.recordLife('conversation', life)).toBe(true)
  f.fails.cuts = true
  expect(await f.workspace.turnsTheAppCut.recordLife('later', life)).toBe(false)
  expect((await f.workspace.turnsTheAppCut.snapshot()).kept.lives.later).toBeUndefined()
  await f.workspace.turnsTheAppCut.forgetConversations(['conversation'])
  expect((await f.workspace.turnsTheAppCut.snapshot()).kept.lives.conversation).toBeUndefined()
  expect(f.diskCuts().lives.conversation).toEqual(life)
  f.fails.cuts = false
  expect(await f.workspace.turnsTheAppCut.recordLife('later', life)).toBe(true)
  expect(f.diskCuts().lives.conversation).toBeUndefined()
  await f.workspace.scheduleAttempts.markResetUnrecorded('conversation', 123)
  expect((await f.workspace.scheduleAttempts.of('conversation')).resetUnmarkedAt).toBe(123)
  await expect(f.workspace.connections.list('claude', false)).rejects.toThrow(
    'outside this explicit fixture',
  )
})

it('shares only the explicitly supplied owner and joins its held semantic ACK across fixture hosts', async () => {
  const f = fictional()
  const first = fixtureHostDeps(f.input)
  const second = fixtureHostDeps({ ...f.input })
  expect(first.workspace).toBe(f.workspace)
  expect(second.workspace).toBe(first.workspace)
  expect(first.usageKept).toBe(f.workspace.usageKept)
  expect(first.signInChanges).toBe(f.workspace.signInChanges)
  expect(second.databaseCompletions).toBe(first.databaseCompletions)
  expect(() => fixtureHostDeps({ ...f.input, workspace: undefined })).toThrow(
    'share the explicit workspace owner',
  )
  expect(() =>
    fixtureHostDeps({ ...f.input, workspace: workspaceBooksForFixture(f.store, f.now, f.ports) }),
  ).toThrow('share the explicit workspace owner')
  await f.workspace.turnsTheAppCut.hydrate(f.now())
  let entered!: () => void
  let release!: () => void
  const active = new Promise<void>((resolve) => {
    entered = resolve
  })
  const acknowledgment = new Promise<void>((resolve) => {
    release = resolve
  })
  const saving = first.databaseCompletions.accept(
    async () => {
      await f.workspace.turnsTheAppCut.recordLife('conversation', {
        since: 1,
        identity: 'known',
        generation: 1,
        launched: 0,
      })
      entered()
      await acknowledgment
    },
    () => undefined,
  )
  let following = false
  const next = second.databaseCompletions.accept(
    async () => {
      following = true
    },
    () => undefined,
  )
  try {
    await active
    expect(f.diskCuts().lives.conversation?.identity).toBe('known')
    expect(following).toBe(false)
  } finally {
    release()
    await saving
    await next
  }
  expect(following).toBe(true)
})

it('uses the same real database for real fixture books, rollback and physical close', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const root = fixtureFolder('brocrew-workspace-fixture-')
  const database = fixtureDatabase(root)
  try {
    const store = createSessionStore(database)
    store.create({
      id: 'conversation',
      provider: 'claude',
      profileId: 'fern',
      cwd: root,
      approvalMode: 'ask',
    })
    const now = () => 123
    const workspace = createSqliteWorkspaceBooks(database, root, store, now)
    const input = {
      ...fixtureHostPaths(() => root),
      store,
      now,
      workspace,
      createRuntime: (provider: Provider) => new FakeRuntime(provider),
      readProviderConfig: fixtureProviderConfig,
      newSessionId: () => 'fictional-conversation',
    }
    const deps = fixtureHostDeps(input)
    expect(deps.workspace).toBe(workspace)
    expect(deps.usageKept).toBe(workspace.usageKept)
    await workspace.turnsTheAppCut.hydrate(now())
    const life = { since: 1, identity: 'known', generation: 1, launched: 0 }
    expect(await workspace.turnsTheAppCut.recordLife('conversation', life)).toBe(true)
    expect(
      database.prepare('SELECT record FROM cut_life WHERE conversation_id = ?').get('conversation'),
    ).toEqual({ record: JSON.stringify(life) })
    const before = await workspace.turnsTheAppCut.snapshot()
    database.exec(
      "CREATE TRIGGER reject_fixture_cut BEFORE INSERT ON cut_life BEGIN SELECT RAISE(ABORT, 'fictional SQLite write failed'); END",
    )
    expect(await workspace.turnsTheAppCut.recordLife('later', life)).toBe(false)
    expect(await workspace.turnsTheAppCut.snapshot()).toEqual(before)
    expect(database.prepare('SELECT COUNT(*) AS n FROM cut_life').get()).toEqual({ n: 1 })
    database.close()
    await expect(workspace.usageKept.read()).rejects.toThrow('not open')
  } finally {
    if (database.open) database.close()
    rmSync(root, { recursive: true, force: true })
  }
})

it('preserves declared cut and profile failure callbacks over the same real writer', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const root = fixtureFolder('brocrew-workspace-callbacks-')
  const database = fixtureDatabase(root)
  try {
    const store = createSessionStore(database)
    store.create({
      id: 'conversation',
      provider: 'claude',
      profileId: 'fern',
      cwd: root,
      approvalMode: 'ask',
    })
    const rawCuts = turnsTheAppCutIn(database)
    let rejectCuts = false
    let rejectProfiles = false
    const saveCuts = vi.fn((kept: KeptCuts) => {
      if (rejectCuts) throw new Error('declared cut failure')
      rawCuts.write(kept)
    })
    const saveProfiles = vi.fn((kept: KeptProfileExecution) => {
      if (rejectProfiles) throw new Error('declared profile failure')
      writeProfileExecution(database, kept)
    })
    const workspace = sqliteWorkspaceBooksForFixture(database, root, store, () => 123, {
      turnsTheAppCut: { read: rawCuts.read, write: saveCuts },
      profileExecution: { read: () => readProfileExecutionIn(database, root), write: saveProfiles },
    })
    await workspace.profileExecution.hydrate(true)
    await workspace.turnsTheAppCut.hydrate(123)
    const life = { since: 1, identity: 'known', generation: 1, launched: 0 }
    expect(await workspace.turnsTheAppCut.recordLife('conversation', life)).toBe(true)
    const beforeCuts = await workspace.turnsTheAppCut.snapshot()
    rejectCuts = true
    expect(await workspace.turnsTheAppCut.recordLife('later', life)).toBe(false)
    expect(await workspace.turnsTheAppCut.snapshot()).toEqual(beforeCuts)
    expect(database.prepare('SELECT COUNT(*) AS n FROM cut_life').get()).toEqual({ n: 1 })
    const beforeProfiles = await workspace.profileExecution.snapshot()
    rejectProfiles = true
    await expect(workspace.profileExecution.setServicesOn(false)).rejects.toThrow(
      'declared profile failure',
    )
    expect(await workspace.profileExecution.snapshot()).toEqual(beforeProfiles)
    expect(saveProfiles).toHaveBeenCalledOnce()
    rejectCuts = false
    rejectProfiles = false
    expect(await workspace.turnsTheAppCut.recordLife('later', life)).toBe(true)
    await workspace.profileExecution.setServicesOn(false)
    expect(database.prepare('SELECT COUNT(*) AS n FROM cut_life').get()).toEqual({ n: 2 })
    expect(
      database
        .prepare('SELECT services_off AS off FROM profile_execution_state WHERE id = 1')
        .get(),
    ).toEqual({ off: 1 })
    expect(saveCuts).toHaveBeenCalledTimes(3)
    expect(saveProfiles).toHaveBeenCalledTimes(2)
  } finally {
    database.close()
    rmSync(root, { recursive: true, force: true })
  }
})
