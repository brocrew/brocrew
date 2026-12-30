import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type { AgentDoor, AgentToLaunch, LaunchedAgent } from '../src/main/agent-launch'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { aDoor, aSignInRecord } from './helpers/a-door'
import { RuntimeHost } from './helpers/test-host'
import { neutralHostDeps, RecordingSink } from './lib/host-fixture'

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

/**
 * A conversation whose program runs on a server has folders there, not here. Everything the host
 * reads about those folders comes from what that machine said, and nothing asks this Mac's disk
 * about a path of the server's, while a conversation on this Mac is read as it always was.
 */

const SERVER_CWD = '/srv/work'
const SERVER_HOME = '/srv/c/profiles/brobot/codex'

const server: ProviderConnection = {
  id: 'server-1',
  provider: 'codex',
  name: 'Build box',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  sshHost: 'build-box',
  enabled: true,
}

const config = {
  home: SERVER_HOME,
  homeEnv: 'CODEX_HOME',
  model: 'm',
  authNote: null,
  files: [{ name: 'config.toml', path: `${SERVER_HOME}/config.toml`, exists: true }],
} as never

let userData: string
let db: AppDatabase
let host: RuntimeHost
/** Every path of this Mac's disk the host was made to look at, by what asked. */
let asked: string[]
let revealed: string[]
let opened: string[]
let cleaned: string[]
let serverRemoved: boolean
/** The files on the server, by their full path there; null while it can't be reached. */
let onTheServer: Record<string, string> | null
let brought: string[]

const native = new FakeProviderSessions()

function anAgentOnTheServer(agent: AgentToLaunch): LaunchedAgent {
  return {
    runtime: new FakeRuntime(agent.provider, { sessions: native }),
    providerHome: SERVER_HOME,
    cwd: SERVER_CWD,
    loginRenewed: false,
    renewal: undefined,
    instructions: undefined,
    builtInSkills: undefined,
    folderOptions: { providerHome: SERVER_HOME },
    afterStart: () => ({ config, memoryNotes: { dir: null, names: new Set() } }),
    readSavedMethods: () => undefined,
    folderIsGone: () => false,
  }
}

function aLocalAgent(agent: AgentToLaunch): LaunchedAgent {
  const home = join(userData, 'provider-homes', agent.provider)
  return {
    ...anAgentOnTheServer(agent),
    providerHome: home,
    cwd: agent.folder === '' ? userData : agent.folder,
    folderOptions: { providerHome: home },
    afterStart: () => ({
      config: { home, homeEnv: 'X', model: 'm', authNote: null, files: [] },
      memoryNotes: { dir: null, names: new Set() },
    }),
  }
}

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'brobot2-server-readers-'))
  db = openDatabase(join(userData, 'app.db'))
  applyMigrations(db, migrationsFolder)
  // The connection is recorded, as adding a server records it.
  db.prepare(
    `INSERT INTO provider_connection (id, provider, name, auth_method, credential_source, ssh_host, enabled)
     VALUES (?, ?, ?, 'sign-in', 'provider-sign-in', ?, 1)`,
  ).run(server.id, server.provider, server.name, server.sshHost)
  serverRemoved = false
  onTheServer = {}
  brought = []
  asked = []
  revealed = []
  opened = []
  cleaned = []
  const base = aDoor(() => userData, [aSignInRecord('codex'), server])
  const door: AgentDoor = {
    ...base,
    recorded: () => base.recorded().filter((one) => !serverRemoved || one.id !== server.id),
    removed: (provider, id) =>
      serverRemoved && provider === server.provider && id === server.id ? server : undefined,
    launchAgent: async (agent) =>
      agent.connectionId === server.id ? anAgentOnTheServer(agent) : aLocalAgent(agent),
    workingFolder: (_profile, typed) => (typed ?? '').trim(),
  }
  host = new RuntimeHost({
    ...neutralHostDeps(() => userData),
    door,
    store: createSessionStore(db),
    providerHomePath: (provider) => join(userData, 'provider-homes', provider),
    newSessionId: () => 'sess_server',
    resolveCwd: () => userData,
    readInstructions: (_provider, cwd, home) => {
      asked.push(`instructions ${cwd} ${home}`)
      return { instructions: { injected: [] } as never, systemHint: undefined }
    },
    readProviderConfig: (_provider, home) => {
      asked.push(`config ${home}`)
      return { home, homeEnv: 'X', model: 'm', authNote: null, files: [] }
    },
    nativeTranscriptPath: (_provider, home) => {
      asked.push(`transcript ${home}`)
      return null
    },
    revealPath: (path) => {
      revealed.push(path)
    },
    openPath: async (path) => {
      opened.push(path)
      return ''
    },
    resourcesRoot: () => join(userData, 'resources'),
    receivedFoldersRoot: () => join(userData, 'received-folders'),
    filesOnServer: (_connection, cwd) => {
      const files = () => {
        if (onTheServer === null) throw new Error('The server did not answer.')
        return onTheServer
      }
      return {
        named: async (texts) =>
          texts.map((text) => (`${cwd}/${text}` in files() ? `${cwd}/${text}` : null)),
        namedEntries: async (texts) =>
          texts.map((text) => {
            const path = `${cwd}/${text}`
            if (text === 'a copied folder' || text === 'example.pkg')
              return { path, kind: 'folder' }
            return path in files() ? { path, kind: 'file' } : null
          }),
        sizeOfFolder: async () => ({ files: 3, bytes: 42 }),
        bringFolder: async (path, into) => {
          const copy = join(mkdtempSync(join(into, 'copy-')), basename(path))
          mkdirSync(copy)
          writeFileSync(join(copy, 'what arrived.txt'), 'contents')
          return { path: copy, omitted: { count: 1, names: ['a socket'] } }
        },
        bring: async (path) => {
          const folder = mkdtempSync(join(userData, 'brought-'))
          const copy = join(folder, basename(path))
          writeFileSync(copy, files()[path]!)
          brought.push(copy)
          return { path: copy, release: () => rmSync(folder, { recursive: true }) }
        },
      }
    },
    stopWorkerCommands: async (cwd) => {
      cleaned.push(cwd)
    },
  })
})

afterEach(async () => {
  await host.closeAll()
  db.close()
  rmSync(userData, { recursive: true, force: true })
})

async function aServerConversation() {
  const sink = new RecordingSink()
  const created = await host.createSession(
    { provider: 'codex', connectionId: server.id, cwd: SERVER_CWD },
    sink,
  )
  asked.length = 0
  return { sink, id: created.sessionId }
}

it('refreshes its configuration from what the server read, and reads no folder here', async () => {
  const { sink, id } = await aServerConversation()
  expect(host.refreshConfig(id, sink)).toMatchObject({
    home: SERVER_HOME,
    files: [{ name: 'config.toml' }],
  })
  expect(asked).toEqual([])
})

it('does not open or show a file of the server on this Mac', async () => {
  const { id } = await aServerConversation()
  expect(host.readConfigFile(id, 'config.toml')).toEqual({ ok: false, reason: 'not-readable' })
  for (const target of [
    { of: 'cwd' as const },
    { of: 'home' as const },
    { of: 'config-file' as const, name: 'config.toml' },
  ]) {
    expect(host.revealPath(id, target)).toEqual({ ok: false, reason: 'no-path' })
  }
  expect(revealed).toEqual([])
  expect(asked).toEqual([])
})

it('does not find a path of its messages on this Mac, even one that exists here', async () => {
  const { id } = await aServerConversation()
  const here = join(userData, 'only-on-this-mac.md')
  writeFileSync(here, 'notes')
  const found = await host.resolveMessagePaths({ sessionId: id, texts: [here] })
  expect(found).toEqual([{ text: here, found: false }])
})

it('keeps a completed server folder in Files with its skipped-entry notice', async () => {
  const { id } = await aServerConversation()
  const text = 'a copied folder'
  expect(await host.resolveMessagePaths({ sessionId: id, texts: [text] })).toMatchObject([
    { text, found: true, kind: 'folder', onServer: true },
  ])
  expect(
    await host.resolveMessagePaths({ sessionId: id, texts: [text], includeFolderSize: true }),
  ).toMatchObject([{ found: true, folderSize: { files: 3, bytes: 42 } }])
  expect(await host.openMessagePath({ sessionId: id, text })).toEqual({ ok: true, did: 'shown' })
  const [copy] = (await host.personDocuments.list()).filter((entry) => entry.title === text)
  expect(copy).toMatchObject({ title: text, form: 'folder', server: null })
  expect(existsSync(join(copy!.path, 'what arrived.txt'))).toBe(true)
  expect(opened).toEqual([copy!.path])
  const event = db
    .prepare("SELECT payload FROM events WHERE session_id = ? AND type = 'document_shown'")
    .get(id) as { payload: string }
  expect(JSON.parse(event.payload)).toMatchObject({
    about: 'Skipped 1 entry while copying: "a socket".',
  })
})

it('reveals a copied package directory without opening it as a program', async () => {
  const { id } = await aServerConversation()
  expect(await host.openMessagePath({ sessionId: id, text: 'example.pkg' })).toEqual({
    ok: true,
    did: 'shown',
  })
  expect(opened).toEqual([])
  expect(revealed).toHaveLength(1)
  expect(basename(revealed[0]!)).toBe('example.pkg')
})

it('finds a file its messages name on the server, and keeps a copy of it when pressed', async () => {
  const { id } = await aServerConversation()
  onTheServer = { [`${SERVER_CWD}/reports/checkout.md`]: '# Checkout\n\nTwo reads.' }
  const texts = ['reports/checkout.md', 'reports/gone.md']
  expect(await host.resolveMessagePaths({ sessionId: id, texts })).toEqual([
    {
      text: texts[0],
      found: true,
      absolute: `${SERVER_CWD}/reports/checkout.md`,
      name: 'checkout.md',
      kind: 'file',
      opens: false,
      onServer: true,
    },
    { text: texts[1], found: false },
  ])
  const pressed = await host.openMessagePath({ sessionId: id, text: texts[0]! })
  expect(pressed).toMatchObject({ ok: true, did: 'kept' })
  // It stands among the conversation's files, under the id the press answered.
  const kept = host.filesKept({ scope: 'tree', conversation: id })
  expect(kept.ok && kept.files.map(({ resourceId, name }) => ({ resourceId, name }))).toEqual([
    { resourceId: 'resourceId' in pressed ? pressed.resourceId : null, name: 'checkout.md' },
  ])
  expect(brought).toHaveLength(1)
  expect(existsSync(brought[0]!)).toBe(false)
  expect(await host.openMessagePath({ sessionId: id, text: texts[1]! })).toEqual({
    ok: false,
    reason: 'gone',
  })
  expect(revealed).toEqual([])
})

it('says why a file of a server that is away could not be copied, and finds none meanwhile', async () => {
  const { id } = await aServerConversation()
  onTheServer = null
  const text = 'reports/checkout.md'
  await expect(host.resolveMessagePaths({ sessionId: id, texts: [text] })).rejects.toThrow()
  expect(await host.openMessagePath({ sessionId: id, text })).toEqual({
    ok: false,
    reason: 'failed',
    why: 'The server did not answer.',
  })
  expect(host.filesKept({ scope: 'tree', conversation: id })).toMatchObject({ files: [] })
})

it('stops no command of this Mac when it ends, and asks about no folder of the server', async () => {
  const { sink, id } = await aServerConversation()
  await host.close(id, sink)
  expect(cleaned).not.toContain(SERVER_CWD)
})

it('reads a closed conversation of the server without asking this Mac about its folders', async () => {
  const { sink, id } = await aServerConversation()
  await host.close(id, sink)
  asked.length = 0
  await host.whatThisAgentWasGiven(id)
  await host.look(id, new RecordingSink(), false)
  expect(asked).toEqual([])
  expect(host.readConfigFile(id, 'config.toml')).toEqual({ ok: false, reason: 'not-readable' })
  expect(host.revealPath(id, { of: 'cwd' })).toEqual({ ok: false, reason: 'no-path' })
  expect(revealed).toEqual([])
})

it('keeps a removed server connection on its machine and reads no Mac folders', async () => {
  const { sink, id } = await aServerConversation()
  serverRemoved = true
  db.prepare('UPDATE provider_connection SET enabled = 0 WHERE id = ?').run(server.id)
  expect(host.refreshConfig(id, sink)).toMatchObject({ home: SERVER_HOME })
  await host.close(id, sink)
  asked.length = 0
  const store = createSessionStore(db)
  await expect(
    host.setSessionSetting(
      id,
      { kind: 'model', model: 'fictional-small', connectionId: aSignInRecord('codex').id },
      sink,
    ),
  ).rejects.toThrow('That conversation stays on its machine.')
  expect(store.connectionOf(id)).toBe(server.id)
  await host.whatThisAgentWasGiven(id)
  await host.look(id, new RecordingSink(), false)
  expect(host.readConfigFile(id, 'config.toml')).toEqual({ ok: false, reason: 'not-readable' })
  expect(host.revealPath(id, { of: 'cwd' })).toEqual({ ok: false, reason: 'no-path' })
  expect(host.deleteVerdict(id)).toMatchObject({
    ok: true,
    stays: expect.arrayContaining([expect.stringContaining('files on the server')]),
  })
  expect(await host.deleteConversation(id, ['records'], sink)).toMatchObject({ done: true })
  expect(asked).toEqual([])
  expect(revealed).toEqual([])
  expect(cleaned).not.toContain(SERVER_CWD)
})

it('reads a conversation on this Mac as it always was', async () => {
  const sink = new RecordingSink()
  const created = await host.createSession({ provider: 'codex', cwd: userData }, sink)
  asked.length = 0
  expect(host.refreshConfig(created.sessionId, sink)).toMatchObject({
    home: join(userData, 'provider-homes', 'codex'),
  })
  expect(asked).toEqual([`config ${join(userData, 'provider-homes', 'codex')}`])
  await host.close(created.sessionId, sink)
  expect(cleaned).toContain(userData)
})
