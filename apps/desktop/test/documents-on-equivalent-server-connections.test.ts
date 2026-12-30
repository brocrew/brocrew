import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { addServerConnection, anotherConnectionToServer } from '../src/main/connections/records'
import { personDocumentsIn } from '../src/main/database/sqlite/workspace/person-documents'
import { disableConnectionRow } from '../src/main/database/sqlite/workspace/provider-connection-rows'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { PersonDocuments, type DocumentServer } from '../src/main/runtime/person-documents'

const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))

let db: AppDatabase
let servers: Map<string, DocumentServer>
let conversations: Map<string, { cwd: string; server: string | null }>
let documents: PersonDocuments
let equivalentServers: boolean
let clock: number

beforeEach(() => {
  db = openDatabase(':memory:')
  applyMigrations(db, migrations)
  const store = createSessionStore(db)
  for (const id of ['bread', 'rolls', 'site'])
    store.create({ id, provider: 'codex', cwd: '', approvalMode: 'ask', profileId: 'default' })

  servers = new Map()
  conversations = new Map()
  equivalentServers = true
  clock = 1_000
  documents = new PersonDocuments({
    store: () => personDocumentsIn(db),
    server: (connection, shownFile) => {
      const server = servers.get(connection)
      if (server !== undefined || !shownFile || !equivalentServers) return server ?? null
      const alternative = anotherConnectionToServer(db, connection)
      return alternative === undefined ? null : (servers.get(alternative.id) ?? null)
    },
    worksIn: (conversation) => conversations.get(conversation) ?? { cwd: '', server: null },
    idsOf: (id) => [id],
    conversationNow: (id) => (conversations.has(id) ? id : null),
    eventsOn: () => 0,
    now: () => (clock += 1_000),
    changed: () => {},
    tell: (id, event) => {
      store.append(id, store.nextOrdinal(id), event, clock)
    },
    reveal: () => {},
    open: async () => '',
  })
})

afterEach(() => db.close())

const theFirst = async () => (await documents.list())[0]!.id

it.each(['after both shows', 'before the second show', 'before the second show in an older app'])(
  'keeps the shown file when its first server connection is removed %s',
  async (removed) => {
    const path = '/bakery/list.md'
    const text = '# Baking list'
    const standing = { path, bytes: Buffer.byteLength(text), updatedAt: 0 }
    const files = {
      look: async () => [standing],
      read: async () => ({ ...standing, head: Buffer.from(text) }),
    }
    const host = 'baker@oven:2222'
    const first = addServerConnection(db, { provider: 'claude', name: 'Oven', host })
    const second = addServerConnection(db, { provider: 'codex', name: 'Oven for Codex', host })
    const otherUser = addServerConnection(db, {
      provider: 'claude',
      name: 'Other user',
      host: 'other@oven:2222',
    })
    const otherPort = addServerConnection(db, {
      provider: 'codex',
      name: 'Other port',
      host: 'baker@oven:2223',
    })
    for (const connection of [first, second, otherUser, otherPort])
      servers.set(connection.id, { host: connection.sshHost!, name: connection.name, files })
    conversations.set('bread', { cwd: '', server: first.id })
    conversations.set('rolls', { cwd: '', server: second.id })

    expect(await documents.show('bread', path)).toMatchObject({ did: 'added' })
    const id = await theFirst()
    const showAgain = () => documents.show('rolls', path, { title: 'Latest baking list' })

    if (removed === 'after both shows') expect(await showAgain()).toMatchObject({ did: 'again' })
    disableConnectionRow(db, first.id, 'Oven (removed)')
    servers.delete(first.id)
    expect(await documents.show('bread', path)).toMatchObject({ did: 'not-shown' })

    if (removed === 'before the second show') {
      expect(await theFirst()).toBe(id)
      expect(await showAgain()).toMatchObject({ did: 'again' })
      expect(personDocumentsIn(db).find(id)?.connection).toBe(second.id)
      equivalentServers = false
      expect(await documents.read(id)).toMatchObject({ ok: true, text })
      equivalentServers = true
    } else if (removed === 'before the second show in an older app') {
      equivalentServers = false
      expect(await showAgain()).toMatchObject({ did: 'added' })
      expect(personDocumentsIn(db).all()).toHaveLength(2)
      equivalentServers = true
    }

    const listed = await documents.list()
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      id,
      path,
      title: 'Latest baking list',
      server: 'Oven for Codex',
      conversations: expect.arrayContaining(['rolls', 'bread']),
    })
    expect(await documents.read(id)).toMatchObject({ ok: true, text })

    if (removed === 'before the second show in an older app') {
      const newerId = personDocumentsIn(db)
        .all()
        .find((row) => row.connection === second.id)!.id
      expect(await documents.show('rolls', path, { title: 'Final baking list' })).toMatchObject({
        did: 'again',
      })
      expect(personDocumentsIn(db).find(id)?.connection).toBe(first.id)
      expect(personDocumentsIn(db).find(newerId)?.title).toBe('Final baking list')
      expect(await documents.lately('rolls')).toMatchObject([{ title: 'Final baking list', path }])
      expect(await documents.list()).toMatchObject([
        {
          id,
          title: 'Final baking list',
          conversations: expect.arrayContaining(['rolls', 'bread']),
        },
      ])
      equivalentServers = false
      expect(await documents.list()).toMatchObject([
        { id: newerId, title: 'Final baking list', conversations: ['rolls'] },
      ])
      equivalentServers = true

      const restored = addServerConnection(db, { provider: 'claude', name: 'Oven', host })
      expect(restored.id).toBe(first.id)
      servers.set(first.id, { host, name: restored.name, files })
      conversations.set('site', { cwd: '', server: second.id })
      clock += 1_000
      expect(
        await documents.show('site', path, { title: 'Baking list after restore' }),
      ).toMatchObject({ did: 'again' })
      const kept = personDocumentsIn(db)
      expect(kept.find(id)?.title).toBe('Baking list after restore')
      expect(kept.find(newerId)?.title).toBe('Final baking list')
      expect(kept.shown()).toContainEqual(
        expect.objectContaining({ document: id, conversation: 'site' }),
      )
      disableConnectionRow(db, first.id, 'Oven (removed)')
      servers.delete(first.id)
    }

    disableConnectionRow(db, second.id, 'Oven for Codex (removed)')
    servers.delete(second.id)
    expect(await documents.list()).toEqual([])
    expect(await documents.read(id)).toEqual({ ok: false, reason: 'no-such-resource' })
  },
)
