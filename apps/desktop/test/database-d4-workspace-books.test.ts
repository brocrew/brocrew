import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { applyMigrations } from '../src/main/db/migrate'
import {
  ARCHIVED_FILE,
  createSqliteArchivedConversations,
  importArchivedFile,
} from '../src/main/database/sqlite/workspace/archived'
import { createSqliteSignInChanges, importSignInChangesFile, SIGN_IN_CHANGES_FILE } from '../src/main/database/sqlite/workspace/sign-in-changes'
import { createSqliteScheduleAttempts } from '../src/main/database/sqlite/workspace/schedule-attempts'
import type { ConversationAttempts } from '../src/main/database/workspace'

import { createSqliteUsageKept } from '../src/main/database/sqlite/workspace/provider-usage'
import { createSqliteProfileExecution, importProfileExecutionFile } from '../src/main/database/sqlite/workspace/profile-execution'
import { createSqliteDraftWriter, readSavedDraftsBook } from '../src/main/database/sqlite/workspace/drafts'
import { createSqliteProviderConnections } from '../src/main/database/sqlite/workspace/connections'
import { NO_USAGE_KEPT } from '../src/main/provider-usage-file'
import { PROFILE_EXECUTION_FILE } from '../src/main/profile-execution-file'
import type { KeptCuts } from '../src/main/database/workspace'

import { readLegacyPersonalSkillsPage } from '../src/main/database/sqlite/workspace/legacy-skills'

import { createSqliteWorkspaceBooks } from '../src/main/database/sqlite/workspace/books'
import { importWorkspaceBooks } from '../src/main/database/sqlite/workspace/legacy-import'

const roots: string[] = []
const databases: AppDatabase[] = []
afterEach(() => {
  for (const database of databases.splice(0)) if (database.open) database.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'brocrew-d4-'))
  roots.push(root)
  const database = openDatabase(join(root, 'brobot2.sqlite'))
  databases.push(database)
  applyMigrations(database, join(__dirname, '../src/main/db/migrations'))
  return { root, database }
}
const attempt = (at: number): ConversationAttempts => ({
  at, attempts: [], admittedAt: null, told: [], runs: {}, notStartedSaid: {},
})

describe('async workspace books', () => {
  it('keeps the first archived timestamp and removes committed ids across hydration', async () => {
    const { database } = setup()
    const archived = await createSqliteArchivedConversations(database)
    await archived.add(['a', 'b'], 5)
    await archived.add(['a'], 9)
    await archived.remove(['b'])
    const again = await createSqliteArchivedConversations(database)
    expect(await again.read()).toEqual(new Map([['a', 5]]))
    expect((await again.read()).get('a')).toBe(5)
    expect((await again.read()).get('b')).toBeUndefined()
  })

  it('rolls back a partially inserted or deleted archived batch', async () => {
    const { database } = setup()
    const archived = await createSqliteArchivedConversations(database)
    await archived.add(['kept'], 1)
    database.exec(`CREATE TRIGGER reject_archive BEFORE INSERT ON archived_conversation
      WHEN NEW.conversation_id = 'bad' BEGIN SELECT RAISE(ABORT, 'archive failed'); END`)
    await expect(archived.add(['first', 'bad'], 2)).rejects.toThrow('archive failed')
    expect(await archived.read()).toEqual(new Map([['kept', 1]]))
    expect(await createSqliteArchivedConversations(database).read()).toEqual(new Map([['kept', 1]]))
    database.exec(`CREATE TRIGGER reject_unarchive BEFORE DELETE ON archived_conversation
      WHEN OLD.conversation_id = 'kept' BEGIN SELECT RAISE(ABORT, 'remove failed'); END`)
    await expect(archived.remove(['kept'])).rejects.toThrow('remove failed')
    expect((await archived.read()).has('kept')).toBe(true)
  })

  it('replaces the entire sign-in map atomically, without losing old rows on rejection', async () => {
    const { database } = setup()
    const changes = createSqliteSignInChanges(database)
    await changes.write(new Map<Provider, number>([['claude', 5]]))
    database.exec(`CREATE TRIGGER reject_sign_in BEFORE INSERT ON sign_in_change
      WHEN NEW.provider = 'codex' BEGIN SELECT RAISE(ABORT, 'sign-in failed'); END`)
    await expect(changes.write(new Map<Provider, number>([['claude', 8], ['codex', 9]]))).rejects.toThrow('sign-in failed')
    expect(await changes.read()).toEqual(new Map([['claude', 5]]))
    database.exec('DROP TRIGGER reject_sign_in')
    await changes.write(new Map<Provider, number>([['codex', 9]]))
    expect(await changes.read()).toEqual(new Map([['codex', 9]]))
  })

  it('keeps unchanged schedule rows untouched and rolls back deletes with failed upserts', async () => {
    const { database } = setup()
    const attempts = createSqliteScheduleAttempts(database)
    await attempts.write({ conversations: { kept: attempt(1), removed: attempt(2) } })
    database.exec(`CREATE TRIGGER reject_schedule_update BEFORE UPDATE ON schedule_attempt
      BEGIN SELECT RAISE(ABORT, 'schedule changed'); END`)
    await attempts.write({ conversations: { kept: attempt(1), removed: attempt(2) } })
    await expect(attempts.write({ conversations: { kept: attempt(3) } })).rejects.toThrow('schedule changed')
    expect(await attempts.read()).toEqual({ conversations: { kept: attempt(1), removed: attempt(2) } })
  })

  it('caps schedule records by age in the same replacement transaction', async () => {
    const { database } = setup()
    const attempts = createSqliteScheduleAttempts(database)
    await attempts.write({ conversations: Object.fromEntries(Array.from({ length: 501 }, (_, at) => [String(at), attempt(at)])) })
    const kept = (await attempts.read()).conversations
    expect(Object.keys(kept)).toHaveLength(500)
    expect(kept['0']).toBeUndefined()
    expect(kept['500']).toEqual(attempt(500))
  })
})

describe('legacy imports through the async workspace seam', () => {
  it('retains invalid JSON, imports a repair, and never replays a marked file', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { root, database } = setup()
    const file = join(root, ARCHIVED_FILE)
    writeFileSync(file, '{broken')
    await importArchivedFile(database, root)
    expect(readFileSync(file, 'utf8')).toBe('{broken')
    const repaired = JSON.stringify({ archived: { a: { at: 5 } } })
    writeFileSync(file, repaired)
    await importArchivedFile(database, root)
    expect(existsSync(file)).toBe(false)
    const archived = await createSqliteArchivedConversations(database)
    expect((await archived.read()).get('a')).toBe(5)
    await archived.remove(['a'])
    writeFileSync(file, repaired)
    await importArchivedFile(database, root)
    expect(existsSync(file)).toBe(false)
    expect(await createSqliteArchivedConversations(database).read()).toEqual(new Map())
  })

  it('rolls imported rows back when the marker fails and retries the retained input', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { root, database } = setup()
    const file = join(root, SIGN_IN_CHANGES_FILE)
    writeFileSync(file, JSON.stringify({ changed: { claude: 5, codex: 9, other: 8 } }))
    database.exec(`CREATE TRIGGER reject_marker BEFORE INSERT ON imported_side_file
      BEGIN SELECT RAISE(ABORT, 'marker failed'); END`)
    await importSignInChangesFile(database, root)
    expect(existsSync(file)).toBe(true)
    expect(await createSqliteSignInChanges(database).read()).toEqual(new Map())
    expect(database.prepare('SELECT count(*) AS n FROM imported_side_file').get()).toEqual({ n: 0 })
    database.exec('DROP TRIGGER reject_marker')
    await importSignInChangesFile(database, root)
    expect(existsSync(file)).toBe(false)
    expect(await createSqliteSignInChanges(database).read()).toEqual(new Map([['claude', 5], ['codex', 9]]))
  })
})

describe('the remaining workspace books', () => {
  it('replaces every usage table together and keeps optional accounts, null values and order', async () => {
    const { database } = setup()
    const usage = createSqliteUsageKept(database)
    const before = {
      readings: { claude: [
        { window: 'later', usedPercent: null, resetsAt: null, at: 2, account: 'account:fictional' },
        { window: 'earlier', usedPercent: 5, resetsAt: 10, at: 1 },
      ], codex: [] },
      seen: { claude: [{ window: 'later', first: 1, last: 2 }], codex: [] },
      readOn: { claude: 'fictional-sign-in' },
    }
    await usage.write(before)
    expect(await usage.read()).toEqual(before)
    database.exec(`CREATE TRIGGER reject_usage BEFORE INSERT ON provider_usage_read_on
      BEGIN SELECT RAISE(ABORT, 'usage failed'); END`)
    await expect(usage.write({ ...NO_USAGE_KEPT, readOn: { codex: 'fictional-next' } })).rejects.toThrow('usage failed')
    expect(await usage.read()).toEqual(before)
  })

  it('replaces cut lives and cuts atomically before acknowledging a continuation', async () => {
    const { root, database } = setup()
    const cuts = (await createSqliteWorkspaceBooks(database, root, createSessionStore(database), () => 1)).turnsTheAppCut
    const before: KeptCuts = {
      lives: { a: { since: 1, identity: 'fictional-account', generation: 0, launched: 1 } },
      cuts: { a: {
        turn: 't', generation: 0, kind: 'quit', cutAt: 2, provider: 'claude', profile: 'fern',
        expected: 'fictional-account', noticeId: 'message-a', aPersonStartedIt: true,
        state: 'pending', at: 2,
      } },
    }
    await cuts.write(before)
    database.exec(`CREATE TRIGGER reject_life BEFORE INSERT ON cut_life
      BEGIN SELECT RAISE(ABORT, 'life failed'); END`)
    await expect(cuts.write({ ...before, cuts: {} })).rejects.toThrow('life failed')
    expect(await cuts.read()).toEqual(before)
  })

  it('distinguishes an absent profile book from an unreadable legacy input', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { root, database } = setup()
    const profiles = createSqliteProfileExecution(database, root, createSessionStore(database))
    expect(await profiles.read()).toEqual({ readable: true, kept: { profiles: {} }, absent: true })
    writeFileSync(join(root, PROFILE_EXECUTION_FILE), '{broken')
    await importProfileExecutionFile(database, root)
    expect(await profiles.read()).toEqual({ readable: false, why: 'profile-execution.json could not be imported' })
    writeFileSync(join(root, PROFILE_EXECUTION_FILE), JSON.stringify({ version: 2, profiles: {}, servicesOff: true }))
    await importProfileExecutionFile(database, root)
    expect(await profiles.read()).toEqual({ readable: true, kept: { profiles: {}, servicesOff: true } })
  })

  it('rolls profile replacement and the services flag back together on failure', async () => {
    const { root, database } = setup()
    const profiles = createSqliteProfileExecution(database, root, createSessionStore(database))
    const before = { profiles: { fern: { kind: 'service' as const, identityCreatedAt: 1 } }, servicesOff: true as const }
    await profiles.write(before)
    database.exec(`CREATE TRIGGER reject_profile_state BEFORE UPDATE ON profile_execution_state
      BEGIN SELECT RAISE(ABORT, 'state failed'); END`)
    await expect(profiles.write({ profiles: {} })).rejects.toThrow('state failed')
    expect(await profiles.read()).toEqual({ readable: true, kept: before })
  })

  it('preserves unknown draft fields, retries a failed packet, and waits for every last book', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { database } = setup()
    database.prepare('INSERT INTO draft (slot, entry) VALUES (?, ?)').run('new', JSON.stringify({
      slot: 'new', text: 'before', attached: [], pinned: true,
    }))
    const writer = createSqliteDraftWriter(database)
    database.exec(`CREATE TRIGGER reject_draft BEFORE INSERT ON draft
      WHEN NEW.slot = 'session:fern' BEGIN SELECT RAISE(ABORT, 'draft failed'); END`)
    await writer.write({ drafts: [
      { slot: 'new', text: 'changed', attached: [] },
      { slot: 'session:fern', text: 'fern', attached: [] },
    ] })
    expect(await readSavedDraftsBook(database)).toEqual({ version: 1, drafts: [
      { slot: 'new', text: 'before', attached: [], pinned: true },
    ] })
    await writer.expectQuitSaves(2)
    const done = vi.fn()
    const waiting = writer.quitSaves().then(done)
    database.exec('DROP TRIGGER reject_draft')
    await writer.write({ drafts: [], cleared: ['new'], last: true })
    await Promise.resolve()
    expect(done).not.toHaveBeenCalled()
    await writer.write({ drafts: [], last: true })
    await waiting
    expect(done).toHaveBeenCalledWith('saved')
    expect(await readSavedDraftsBook(database)).toEqual({ version: 1, drafts: [
      { slot: 'new', text: 'changed', attached: [], pinned: true },
      { slot: 'session:fern', text: 'fern', attached: [] },
    ] })
  })

  it('reports failed final drafts and retries before allowing close', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { database } = setup()
    const writer = createSqliteDraftWriter(database)
    database.exec(`CREATE TRIGGER reject_draft BEFORE INSERT ON draft
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
    await writer.expectQuitSaves(1)
    const packet = { drafts: [{ slot: 'new', text: 'unsent', attached: [] }], last: true }
    await writer.write(packet)
    expect(await writer.quitSaves()).toBe('failed')
    database.exec('DROP TRIGGER reject_draft')
    await writer.expectQuitSaves(1)
    await writer.write(packet)
    expect(await writer.quitSaves()).toBe('saved')
    expect(await readSavedDraftsBook(database)).toEqual({ version: 1, drafts: packet.drafts })
  })

  it('preserves legacy connection precedence and rejects unavailable or conflicting routes', async () => {
    const { database } = setup()
    const connections = createSqliteProviderConnections(database)
    expect((await connections.list('claude', false)).map((row) => row.id)).toEqual(['claude:sign-in'])
    expect((await connections.resolve({ provider: 'claude', keySaved: true })).id).toBe('claude:api-key')
    await expect(connections.resolve({ provider: 'claude', connectionId: 'claude:sign-in', keySaved: true })).rejects.toThrow('conflicts with the current credential route')
    await expect(connections.resolve({ provider: 'claude', connectionId: 'claude:api-key', keySaved: false })).rejects.toThrow('unavailable')
    await expect(connections.resolve({ provider: 'claude', connectionId: 'codex:sign-in', keySaved: false })).rejects.toThrow('unavailable')
  })
})

it('reads legacy personal skills in bounded pages and keeps malformed metadata distinct from absence', async () => {
  const { database } = setup()
  const version = database.prepare(`INSERT INTO skill_version
    (id, skill_id, version_key, metadata, body, sha256, bytes, created_at)
    VALUES (?, ?, 'v1', ?, 'x', 'fictional-digest', 1, 1)`)
  const current = database.prepare('INSERT INTO skill_current (id, alias, current_version, active) VALUES (?, ?, ?, 1)')
  for (let number = 0; number < 17; number++) {
    const name = `recipe-${String(number).padStart(2, '0')}`
    const id = `person/${name}`
    version.run(`${id}@v1`, id, JSON.stringify({ name, origin: { kind: 'person' } }))
    current.run(id, name, `${id}@v1`)
  }
  const first = await readLegacyPersonalSkillsPage(database, 0)
  expect(first.skills).toHaveLength(16)
  expect(first.more).toBe(true)
  expect(first.skills[0]).toEqual({ id: 'person/recipe-00', name: 'recipe-00', body: 'x' })
  expect(await readLegacyPersonalSkillsPage(database, 16)).toEqual({
    skills: [{ id: 'person/recipe-16', name: 'recipe-16', body: 'x' }], more: false,
  })
  version.run('person/zzz@v1', 'person/zzz', JSON.stringify({ name: 'different', origin: { kind: 'person' } }))
  current.run('person/zzz', 'zzz', 'person/zzz@v1')
  await expect(readLegacyPersonalSkillsPage(database, 17)).rejects.toThrow('Skills could not be read.')
})

it('keeps startup import order separate from binding and never imports again during binding', async () => {
  const { root, database } = setup()
  const files = [
    'archived.json', 'sign-in-changes.json', 'provider-usage.json', 'schedule-attempts.json',
    'turns-the-app-cut.json', 'drafts.json', 'profile-execution.json',
  ]
  for (const file of files) writeFileSync(join(root, file), JSON.stringify({ version: 2, profiles: {} }))
  importWorkspaceBooks(database, root)
  expect(database.prepare('SELECT name FROM imported_side_file ORDER BY rowid').all()).toEqual(files.map((name) => ({ name })))
  writeFileSync(join(root, 'archived.json'), JSON.stringify({ archived: { recreated: { at: 5 } } }))
  const books = await createSqliteWorkspaceBooks(database, root, createSessionStore(database), () => 1)
  expect(existsSync(join(root, 'archived.json'))).toBe(true)
  expect(await books.archived.read()).toEqual(new Map())
})
