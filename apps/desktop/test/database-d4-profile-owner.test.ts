import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { createSqliteProfileExecution } from '../src/main/database/sqlite/workspace/profile-execution'

const roots: string[] = []
const databases: AppDatabase[] = []
afterEach(() => {
  for (const database of databases.splice(0)) if (database.open) database.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})
async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-d4-profile-'))
  roots.push(root)
  const database = openDatabase(join(root, 'brobot2.sqlite'))
  databases.push(database)
  applyMigrations(database, join(__dirname, '../src/main/db/migrations'))
  const store = createSessionStore(database, () => 1_800_000_000_000)
  const first = store.createAgentIdentity({ slug: 'fern', displayName: null, provider: 'claude' }, { by: 'a-person' })!
  const second = store.createAgentIdentity({ slug: 'moss', displayName: null, provider: 'claude' }, { by: 'a-person' })!
  const owner = createSqliteProfileExecution(database, root, store)
  await owner.hydrate(true)
  return { root, database, store, owner, first, second }
}

describe('the one profile execution owner', () => {
  it('keeps different profiles when both commands are admitted before either caller continues', async () => {
    const { owner, first, second } = await setup()
    const a = owner.createService(first.id, first.createdAt)
    const b = owner.createService(second.id, second.createdAt)
    await Promise.all([a, b])
    const read = await owner.read()
    expect(read).toEqual({ readable: true, kept: { profiles: {
      [first.id]: { kind: 'service', identityCreatedAt: first.createdAt },
      [second.id]: { kind: 'service', identityCreatedAt: second.createdAt },
    } } })
    expect((await owner.snapshot()).read).toEqual(read)
  })

  it('does not expose a required service creation that failed its transaction', async () => {
    const { database, owner, first, second } = await setup()
    await owner.createService(first.id, first.createdAt)
    const before = await owner.snapshot()
    database.exec(`CREATE TRIGGER reject_profile BEFORE INSERT ON profile_execution
      BEGIN SELECT RAISE(ABORT, 'cannot save service'); END`)
    await expect(owner.createService(second.id, second.createdAt)).rejects.toThrow('cannot save service')
    expect(await owner.snapshot()).toEqual(before)
    expect(await owner.read()).toEqual(before.read)
  })

  it('retains an ordinary completed reservation on failure and flushes it with the next whole save', async () => {
    const { database, owner, first, second } = await setup()
    await owner.createService(first.id, first.createdAt)
    await owner.reserveService(first.id, 'service-conversation', first.slug)
    database.exec(`CREATE TRIGGER reject_profile BEFORE INSERT ON profile_execution
      BEGIN SELECT RAISE(ABORT, 'cannot settle service'); END`)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(owner.finishServiceReservation(first.id, 'service-conversation', true)).resolves.toBeUndefined()
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('cannot settle service'))
    const dirty = (await owner.snapshot()).read
    expect(dirty.readable && dirty.kept.profiles[first.id]?.serviceConversation).toBe('service-conversation')
    const disk = await owner.read()
    expect(disk.readable && disk.kept.profiles[first.id]?.reserved).toBe('service-conversation')
    database.exec('DROP TRIGGER reject_profile')
    await owner.createService(second.id, second.createdAt)
    expect(await owner.read()).toEqual((await owner.snapshot()).read)
  })

  it('rejects a competing same-service reservation and ignores an older completion', async () => {
    const { owner, first } = await setup()
    await owner.createService(first.id, first.createdAt)
    const accepted = owner.reserveService(first.id, 'first-conversation', first.slug)
    const duplicate = owner.reserveService(first.id, 'second-conversation', first.slug)
    await accepted
    await expect(duplicate).rejects.toThrow('not a service without a conversation')
    await owner.finishServiceReservation(first.id, 'second-conversation', true)
    const read = (await owner.snapshot()).read
    expect(read.readable && read.kept.profiles[first.id]?.reserved).toBe('first-conversation')
  })

  it('uses the latest normal-worker pool and does not accept a stale next number', async () => {
    const { owner, first } = await setup()
    const input = { identity: first.id, identityCreatedAt: first.createdAt,
      giver: 'giver', number: 1, newborn: true,
      assignment: { piece: 'piece', giver: 'giver' } }
    const a = owner.prepareNormalWorker({ ...input, conversation: 'first-worker' })
    const b = owner.prepareNormalWorker({ ...input, conversation: 'second-worker' })
    await a
    await expect(b).rejects.toThrow('No work was given')
    await owner.bindNormalWorker(first.id, 'giver', 1, 'first-worker')
    await owner.releaseNormalAssignment(first.id, first.createdAt, 'giver', 'first-worker', 'other-piece')
    let read = (await owner.snapshot()).read
    expect(read.readable && read.kept.profiles[first.id]?.workerPools?.[0]?.workers[0]?.assignment?.piece).toBe('piece')
    await owner.releaseNormalAssignment(first.id, first.createdAt, 'giver', 'first-worker', 'piece')
    read = (await owner.snapshot()).read
    expect(read.readable && read.kept.profiles[first.id]?.workerPools?.[0]?.workers[0]?.assignment).toBeUndefined()
  })

  it('keeps required service switches unchanged on failure, including all profile entries', async () => {
    const { database, owner, first } = await setup()
    await owner.createService(first.id, first.createdAt)
    database.exec(`CREATE TRIGGER reject_flag BEFORE UPDATE ON profile_execution_state
      BEGIN SELECT RAISE(ABORT, 'cannot switch'); END`)
    await expect(owner.setServicesOn(false)).rejects.toThrow('cannot switch')
    const read = (await owner.snapshot()).read
    expect(read.readable && read.kept.servicesOff).toBeUndefined()
    expect(await owner.read()).toEqual(read)
  })

  it('retains reconciled state after cleanup failure and flushes it with a later accepted mutation', async () => {
    const { database, owner, first } = await setup()
    await owner.write({ profiles: { missing: { kind: 'service', identityCreatedAt: 1 } } })
    const hydration = await owner.hydrate(true)
    expect(hydration.changed).toBe(true)
    expect(hydration.read).toEqual({ readable: true, kept: { profiles: {} } })
    database.exec(`CREATE TRIGGER reject_flag BEFORE UPDATE ON profile_execution_state
      BEGIN SELECT RAISE(ABORT, 'cleanup failed'); END`)
    await expect(owner.flushReconciled()).rejects.toThrow('cleanup failed')
    expect((await owner.snapshot()).read).toEqual(hydration.read)
    database.exec('DROP TRIGGER reject_flag')
    await owner.createService(first.id, first.createdAt)
    const read = await owner.read()
    expect(read.readable && read.kept.profiles['missing']).toBeUndefined()
  })

  it('reads another app’s book without applying its reconciliation or permitting mutations', async () => {
    const { owner, first } = await setup()
    await owner.write({ profiles: { missing: { kind: 'service', identityCreatedAt: 1 } } })
    const hydration = await owner.hydrate(false)
    expect(hydration.changed).toBe(false)
    expect(hydration.conflicts).toContain('missing')
    expect(hydration.read.readable && hydration.read.kept.profiles['missing']).toBeDefined()
    await expect(owner.createService(first.id, first.createdAt)).rejects.toThrow('app may be open twice')
  })
  it('keeps the existing pool-removal refusal when a prepared give reaches the owner later', async () => {
    const { owner, first } = await setup()
    await owner.prepareNormalWorker({ identity: first.id, identityCreatedAt: first.createdAt,
      giver: 'giver', conversation: 'first-worker', number: 1, newborn: true,
      assignment: { piece: 'piece', giver: 'giver' } })
    await owner.markNormalPoolsRemoving([{ identity: first.id, giver: 'giver' }])
    const before = await owner.snapshot()
    await expect(owner.prepareNormalWorker({ identity: first.id, identityCreatedAt: first.createdAt,
      giver: 'giver', conversation: 'second-worker', number: 2, newborn: true,
      assignment: { piece: 'second-piece', giver: 'giver' } })).rejects.toThrow('No work was given')
    expect(await owner.snapshot()).toEqual(before)
    const read = before.read
    expect(read.readable && read.kept.profiles[first.id]?.workerPools?.[0]?.removing).toBe(true)
  })

  it('preserves the unreadable service-delete no-op and original going error', async () => {
    const { database, owner, first } = await setup()
    await owner.createService(first.id, first.createdAt)
    database.prepare('UPDATE profile_execution SET entry = ?').run('{broken')
    const hydrated = await owner.hydrate(true)
    expect(hydrated.read.readable).toBe(false)
    await expect(owner.serviceConversationIs(first.id, 'conversation', 'gone')).resolves.toBeUndefined()
    await expect(owner.serviceConversationIs(first.id, 'conversation', 'kept')).resolves.toBeUndefined()
    await expect(owner.serviceConversationIs(first.id, 'conversation', 'going')).rejects.toThrow('this is not the conversation kept as the service’s')
  })

  it('keeps the original no-profile-book default until explicit hydration, while raw storage reads stay explicit', async () => {
    const { database, root, store, owner, first } = await setup()
    await owner.createService(first.id, first.createdAt)
    const unhydrated = createSqliteProfileExecution(database, root, store)
    expect(await unhydrated.kindOf(first.slug)).toBe('normal')
    expect(await unhydrated.serviceAgent(first.slug)).toEqual({ is: 'normal' })
    const stored = await unhydrated.read()
    expect(stored.readable && stored.kept.profiles[first.id]?.kind).toBe('service')
    expect(await unhydrated.kindOf(first.slug)).toBe('normal')
    await unhydrated.hydrate(true)
    expect(await unhydrated.kindOf(first.slug)).toBe('service')
    expect(await unhydrated.serviceAgent(first.slug)).toEqual({ is: 'service', identity: first.id, conversation: null })
  })

})
