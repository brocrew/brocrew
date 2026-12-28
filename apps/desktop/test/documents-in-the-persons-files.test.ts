import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, parse, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { addServerConnection, anotherConnectionToServer } from '../src/main/connections/records'
import { disableConnectionRow } from '../src/main/database/sqlite/workspace/provider-connection-rows'
import { applyMigrations } from '../src/main/db/migrate'
import { personDocument } from '../src/main/db/schema'
import { createSessionStore } from '../src/main/db/session-store'
import { personDocumentsIn } from '../src/main/database/sqlite/workspace/person-documents'
import { documentsHere } from '../src/main/documents-here'
import { documentsThere } from '../src/main/remote-server/documents-there'
import { PersonDocuments, type DocumentServer } from '../src/main/runtime/person-documents'
import { answerInWords } from '../src/main/runtime/agent-tool-answer-words'
import { refuseResource } from '../src/main/resources/resources'
import { createReadDocumentTool } from '../src/main/runtime/tool-families/documents'
import { readerFields } from '../src/main/runtime/tool-families/reader-inputs'
import {
  createFindShownTool,
  createShowToPersonTool,
} from '../src/main/runtime/tool-families/shown-to-person'

const migrations = fileURLToPath(new URL('../src/main/db/migrations', import.meta.url))
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/** The bakery's folder here, and a "server": a folder that a stand-in `ssh` runs its command in. */
let work: string
let shop: string
let there: string
let db: AppDatabase
let servers: Map<string, DocumentServer>
let changes: number
/** How much has happened in the conversations on the server. */
let events: number
/** The app's clock: a second on with each document added. */
let clock: number
let shown: string[]
let opened: string[]
/** What was written into the conversations, and where. */
let store: ReturnType<typeof createSessionStore>
/** The conversations there are, each with where it works. */
let conversations: Map<string, { cwd: string; server: string | null }>
let conversationNow: Mock<(id: string) => string | null>
let documents: PersonDocuments
let equivalentServers: boolean

const away = (is: boolean) =>
  is ? writeFileSync(join(work, 'away'), '') : unlinkSync(join(work, 'away'))
const looksThere = () =>
  existsSync(join(work, 'log')) ? readFileSync(join(work, 'log'), 'utf8').split('\n').length - 1 : 0

beforeEach(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'person documents ')))
  shop = join(work, 'shop')
  there = join(work, 'there')
  for (const folder of [shop, there]) mkdirSync(folder)
  writeFileSync(
    join(work, 'ssh'),
    `#!/bin/sh
echo look >> "${work}/log"
[ -e "${work}/away" ] && { echo 'ssh: connect to host oven port 22: timed out' >&2; exit 255; }
echo 'Welcome to the oven.'
for command; do :; done
HOME="${there}" exec sh -c "$command"
`,
    { mode: 0o755 },
  )
  db = openDatabase(join(work, 'workspace.sqlite'))
  applyMigrations(db, migrations)
  const oven = { host: 'oven', files: documentsThere('oven', { program: join(work, 'ssh') }) }
  servers = new Map([
    ['claude-oven', { ...oven, name: 'Oven' }],
    ['codex-oven', { ...oven, name: 'Oven for Codex' }],
  ])
  conversations = new Map([
    ['site', { cwd: shop, server: null }],
    ['menu', { cwd: shop, server: null }],
    ['bread', { cwd: there, server: 'claude-oven' }],
    ['rolls', { cwd: there, server: 'codex-oven' }],
  ])
  changes = 0
  events = 0
  shown = []
  opened = []
  store = createSessionStore(db)
  for (const id of ['site', 'menu', 'bread', 'rolls', 'nowhere'])
    store.create({ id, provider: 'codex', cwd: work, approvalMode: 'ask', profileId: 'default' })
  clock = 1_000
  conversationNow = vi.fn((id: string) => (conversations.has(id) ? id : null))
  equivalentServers = true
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
    conversationNow,
    eventsOn: () => events,
    now: () => (clock += 1_000),
    changed: () => (changes += 1),
    tell: (id, event) => {
      store.append(id, store.nextOrdinal(id), event, clock)
    },
    reveal: (path) => shown.push(path),
    open: async (path) => {
      opened.push(path)
      return ''
    },
  })
})
afterEach(() => {
  db.close()
  rmSync(work, { recursive: true, force: true })
})

const write = (folder: string, name: string, text: string | Buffer, minute = 0): string => {
  const path = join(folder, name)
  writeFileSync(path, text)
  // As a date: a number below zero is taken for now.
  const at = new Date(minute * 60_000)
  utimesSync(path, at, at)
  return path
}
/** The id of the document that stands first in the workspace's list. */
const theFirst = async () => (await documents.list())[0]!.id
const titles = async (conversation?: string) =>
  (await documents.list())
    .filter((one) => conversation === undefined || one.conversations.includes(conversation))
    .map(({ title }) => title)

describe('the table', () => {
  it('is the one that 0.2.93 made, and the schema says the same', () => {
    const columns = db.pragma('table_info(person_document)') as {
      name: string
      type: string
      notnull: number
      pk: number
    }[]
    expect(
      columns.map(({ name, type, notnull, pk }) => [name, type.toUpperCase(), notnull, pk]),
    ).toEqual([
      ['id', 'TEXT', 1, 1],
      ['connection', 'TEXT', 0, 0],
      ['path', 'TEXT', 1, 0],
      ['title', 'TEXT', 1, 0],
      ['about', 'TEXT', 0, 0],
      ['added_at', 'INTEGER', 1, 0],
    ])
    expect(
      getTableConfig(personDocument).columns.map((one) => [
        one.name,
        one.getSQLType().toUpperCase(),
        one.notNull ? 1 : 0,
        one.primary ? 1 : 0,
      ]),
    ).toEqual(columns.map(({ name, type, notnull, pk }) => [name, type.toUpperCase(), notnull, pk]))
  })
})

describe('documents on this computer', () => {
  it('are none at first, and stand in both lists once an agent showed one', async () => {
    expect(await titles()).toEqual([])
    write(shop, 'progress.md', '# Website progress\n', 5)
    expect(await documents.show('site', 'progress.md')).toEqual({
      did: 'added',
      title: 'Website progress',
    })
    expect(changes).toBe(1)
    const row = {
      id: expect.stringMatching(/^doc_[0-9a-f]{32}$/),
      title: 'Website progress',
      about: null,
      name: 'progress.md',
      path: join(shop, 'progress.md'),
      form: 'markdown',
      updatedAt: 300_000,
      server: null,
      opens: 'preview',
      conversations: ['site'],
      shownAt: clock,
      firstShownAt: clock,
    }
    expect(await documents.list()).toEqual([row])
    expect(await titles('menu')).toEqual([])
  })

  it('take the title given, the page’s own, or the file name', async () => {
    write(shop, 'a.md', '# Its own\n')
    write(shop, 'b.html', '<title>Prices and opening hours</title>')
    write(shop, 'c.csv', 'bread,3\n')
    await documents.show('site', 'a.md', { title: 'The one given' })
    await documents.show('site', 'b.html')
    await documents.show('site', 'c.csv')
    expect((await titles()).sort()).toEqual(['Prices and opening hours', 'The one given', 'c.csv'])
  })

  it('stand once, whoever shows the file again and however its path is written', async () => {
    write(shop, 'progress.md', '# Website progress\n')
    symlinkSync(shop, join(work, 'the shop'))
    const [first, second] = await Promise.all([
      documents.show('site', 'progress.md'),
      documents.show('menu', join(work, 'the shop', '.', 'progress.md')),
    ])
    expect([first.did, second.did].sort()).toEqual(['added', 'again'])
    expect(await titles()).toEqual(['Website progress'])
    expect(await titles('site')).toEqual(['Website progress'])
    expect(await titles('menu')).toEqual(['Website progress'])
  })

  it('leave with their file, and come back with it', async () => {
    const path = write(shop, 'progress.md', '# Website progress\n')
    await documents.show('site', path)
    renameSync(path, join(shop, 'moved.md'))
    expect(await titles()).toEqual([])
    const id = personDocumentsIn(db).all()[0]!.id
    expect(await documents.read(id)).toEqual({ ok: false, reason: 'gone' })
    expect(await documents.reveal(id)).toEqual({ ok: false, reason: 'gone' })
    renameSync(join(shop, 'moved.md'), path)
    expect(await titles('site')).toEqual(['Website progress'])
  })

  it('stay in the workspace when the conversation is deleted', async () => {
    write(shop, 'progress.md', '# Website progress\n')
    await documents.show('site', 'progress.md')
    conversations.delete('site')
    expect(await documents.list()).toMatchObject([{ title: 'Website progress', conversations: [] }])
  })

  it('resolves each showing conversation once per list, including deleted ones', async () => {
    for (const name of ['progress.md', 'menu.md']) {
      write(shop, name, `# ${name}\n`)
      await documents.show('site', name)
      await documents.show('menu', name)
    }
    conversations.delete('site')
    expect(await documents.list()).toMatchObject([
      { conversations: ['menu'] },
      { conversations: ['menu'] },
    ])
    expect(conversationNow.mock.calls.flat().sort()).toEqual(['menu', 'site'])

    conversationNow.mockImplementation((id) => (id === 'menu' ? 'reopened-menu' : null))
    expect(await documents.list()).toMatchObject([
      { conversations: ['reopened-menu'] },
      { conversations: ['reopened-menu'] },
    ])
  })

  it('come last changed first, and open as they are now', async () => {
    write(shop, 'old.md', '# Old\n', 1)
    write(shop, 'new.md', '# New\n', 2)
    await documents.show('site', 'new.md')
    await documents.show('site', 'old.md')
    expect(await titles()).toEqual(['New', 'Old'])
    write(shop, 'old.md', '# Old\nThe menu is ready.\n', 3)
    expect(await titles()).toEqual(['Old', 'New'])
    const id = await theFirst()
    expect(await documents.read(id)).toEqual({
      ok: true,
      resourceId: id,
      name: 'old.md',
      path: join(shop, 'old.md'),
      form: 'markdown',
      text: '# Old\nThe menu is ready.\n',
      bytes: 25,
      as: expect.any(String),
    })
    expect(await documents.reveal(id)).toEqual({ ok: true })
    expect(shown).toEqual([join(shop, 'old.md')])
  })

  it('lists the latest show that was new or said what changed, regardless of later saves', async () => {
    const path = write(shop, 'progress.md', '# Website progress\n')
    await documents.show('site', path)
    const first = clock
    writeFileSync(path, '# Website progress, saved again\n')
    await documents.show('menu', path)
    expect(await documents.list()).toMatchObject([{ firstShownAt: first }])
    expect((await documents.list())[0]).not.toHaveProperty('changedShownAt')

    await documents.show('menu', path, { words: 'Added the menu.' })
    const changed = clock
    await documents.show('site', path)
    expect(await documents.list()).toMatchObject([{ firstShownAt: first, changedShownAt: changed }])
  })

  it('say whether one that is open is still what was read, without reading it', async () => {
    const file = join(shop, 'list.md')
    writeFileSync(file, '200 cups')
    await documents.show('site', file, {})
    const { id } = (await documents.list())[0]!
    const stands = async () => {
      const now = await documents.now(id)
      return now.ok ? now.as : now.reason
    }
    const read = (await documents.read(id)) as { as?: string }
    expect(await stands()).toBe(read.as)
    // As long as before: only its time tells.
    writeFileSync(file, '240 cups')
    utimesSync(file, 2_000, 2_000)
    expect(await stands()).not.toBe(read.as)
    unlinkSync(file)
    expect(await stands()).toBe('gone')
    mkdirSync(file)
    expect(await stands()).toBe('gone')
    expect(await documents.now('doc_nowhere')).toMatchObject({ reason: 'no-such-resource' })
  })

  it('draw a picture, and only what is one', async () => {
    write(shop, 'loaf.png', PNG)
    write(shop, 'not.png', 'words')
    await documents.show('site', 'loaf.png')
    await documents.show('site', 'not.png')
    const drawn = await Promise.all(
      personDocumentsIn(db)
        .all()
        .map(async ({ id }) => [await documents.read(id), await documents.draw(id)]),
    )
    expect(drawn).toMatchObject([
      [
        { ok: true, form: 'image', text: null, bytes: PNG.length },
        { ok: true, drawnAs: 'image/png', bytes: new Uint8Array(PNG) },
      ],
      [{ ok: true }, { ok: false, reason: 'not-what-its-name-says' }],
    ])
  })

  it('are not made of nothing', async () => {
    expect(await documents.show('site', 'none.md')).toEqual({
      did: 'not-shown',
      why: `There is nothing at ${join(shop, 'none.md')}, so nothing was shown. Save it first, or check the path.`,
    })
    expect(personDocumentsIn(db).all()).toEqual([])
    expect(lines('site')).toEqual([])
  })

  it('are gone where a folder took their place', async () => {
    const page = write(shop, 'prices.html', '<title>Prices</title>')
    await documents.show('site', page)
    const id = await theFirst()
    unlinkSync(page)
    mkdirSync(page)
    const gone = { ok: false, reason: 'gone' }
    expect(await titles()).toEqual([])
    expect(await documents.find('site', '')).toEqual([])
    for (const act of ['read', 'reveal', 'open'] as const)
      expect(await documents[act](id)).toEqual(gone)
    expect([shown, opened]).toEqual([[], []])
  })

  it('need a full path where a conversation has no folder', async () => {
    const path = write(shop, 'progress.md', '# Website progress\n')
    expect(await documents.show('nowhere', 'progress.md')).toEqual({
      did: 'not-shown',
      why: 'This conversation has no folder, so nothing was shown. Give the full path.',
    })
    expect(await documents.show('nowhere', path)).toMatchObject({ did: 'added' })
  })
})

/** The lines written into a conversation, in their order. */
const lines = (conversation: string) =>
  (
    db
      .prepare(
        "SELECT payload FROM events WHERE session_id = ? AND type = 'document_shown' ORDER BY ordinal",
      )
      .all(conversation) as { payload: string }[]
  ).map(({ payload }) => JSON.parse(payload) as unknown)

describe('what was shown in a conversation', () => {
  it('is written there, new the first time, in the words of then', async () => {
    write(shop, 'progress.md', '# Website progress\n')
    await documents.show('site', 'progress.md')
    const document = await theFirst()
    await documents.show('site', 'progress.md', { words: 'Step 2 is done' })
    await documents.show('site', 'progress.md', { title: 'The new website' })
    await documents.show('menu', 'progress.md', { words: 'Prices are in' })
    const line = {
      type: 'document_shown',
      document,
      name: 'progress.md',
      path: join(shop, 'progress.md'),
      form: 'markdown',
      opens: 'preview',
      server: null,
      isNew: false,
    }
    expect(lines('site')).toEqual([
      { ...line, title: 'Website progress', isNew: true },
      { ...line, title: 'Website progress', words: 'Step 2 is done' },
      { ...line, title: 'The new website' },
    ])
    expect(lines('menu')).toEqual([{ ...line, title: 'The new website', words: 'Prices are in' }])
    expect(await titles()).toEqual(['The new website'])
    expect(await titles('menu')).toEqual(['The new website'])
    expect(await titles('bread')).toEqual([])
  })

  it('keeps the title and the purpose said last, and leaves what is not said', async () => {
    write(shop, 'progress.md', '# Website progress\n')
    await documents.show('site', 'progress.md', { about: 'What is next' })
    await documents.show('menu', 'progress.md', { title: 'The new website' })
    clock += 5_000
    await documents.show('site', 'progress.md', { about: 'What is done' })
    expect(await documents.list()).toMatchObject([
      {
        title: 'The new website',
        about: 'What is done',
        conversations: ['site', 'menu'],
        shownAt: clock,
      },
    ])
    expect(lines('site')).toMatchObject([
      { title: 'Website progress', about: 'What is next' },
      { title: 'The new website', about: 'What is done' },
    ])
  })

  it('says what a press does', async () => {
    const files = ['a.md', 'b.html', 'c.pdf', 'd.png', 'e.json', 'f.zip', 'g']
    for (const name of files) await documents.show('site', write(shop, name, name))
    const listed = await documents.list()
    expect(listed.map(({ name, opens }) => `${name} ${opens}`).sort()).toEqual([
      'a.md preview',
      'b.html preview',
      'c.pdf preview',
      'd.png preview',
      'e.json preview',
      'f.zip folder',
      'g folder',
    ])
  })

  it('hands a page the files where it is, and none for a document it does not know', async () => {
    const page = write(shop, 'prices.html', '<img src="shop.png">')
    write(shop, 'shop.png', 'a picture')
    await documents.show('site', page)
    const id = await theFirst()
    const beside = async (name: string) => (await documents.beside(id, name))?.toString() ?? null
    expect(await beside(page)).toBe('<img src="shop.png">')
    expect(await beside(join(shop, 'shop.png'))).toBe('a picture')
    expect(await beside(join(shop, 'missing.png'))).toBeNull()
    const look = write(work, 'look.css', 'h1{}')
    expect(await beside(look)).toBe('h1{}')
    expect(await documents.beside('doc_unknown', page)).toBeNull()
  })

  it('opens what a page links to: a page in the browser, a file as from a path in a message', async () => {
    const page = write(shop, 'prices.html', '<a href="notes.md">Notes</a>')
    const notes = write(shop, 'notes.md', '# Notes')
    const program = write(shop, 'run.command', 'echo no')
    await documents.show('site', page)
    const id = await theFirst()
    const more = write(shop, 'more.html', '<title>More</title>')
    const missing = [join(shop, 'missing.md'), join(shop, 'missing.html')]
    for (const path of [...missing, notes, program, more])
      expect(documents.openBeside(id, path)).toBe(false)
    expect(documents.openBeside('doc_unknown', notes)).toBe(false)
    await vi.waitFor(() => expect([opened.length, shown]).toEqual([2, [program]]))
    expect([...opened].sort()).toEqual([more, notes].sort())
  })

  it('opens a page in the browser, and nothing else', async () => {
    const page = write(shop, 'prices.html', '<title>Prices</title>')
    await documents.show('site', page)
    const id = await theFirst()
    expect(await documents.open(id)).toEqual({ ok: true })
    expect(opened).toEqual([page])
    unlinkSync(page)
    expect(await documents.open(id)).toEqual({ ok: false, reason: 'gone' })
    write(shop, 'run.command', 'echo no')
    await documents.show('site', 'run.command')
    expect(await documents.open(await theFirst())).toEqual({ ok: false, reason: 'not-here' })
    symlinkSync(join(shop, 'run.command'), join(shop, 'link.html'))
    await documents.show('site', 'link.html')
    const link = (await documents.list()).find(({ name }) => name === 'link.html')!
    expect(await documents.open(link.id)).toEqual({ ok: false, reason: 'not-here' })
    expect(opened).toEqual([page])
  })
})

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

describe.skipIf(process.platform === 'win32')('documents on a server', () => {
  it('are listed without asking the server', async () => {
    write(there, 'baking list.md', '# Baking list – Brötchen\n', 7)
    write(there, 'prices.html', '<title>Prices</title>')
    write(there, 'oven.zip', 'zip')
    for (const name of ['baking list.md', 'prices.html', 'oven.zip'])
      await documents.show('bread', name)
    away(true)
    const before = looksThere()
    const listed = await documents.list()
    expect(await documents.find('site', 'prices')).toMatchObject([{ elsewhere: 'Oven' }])
    expect(looksThere()).toBe(before)
    expect(listed.map((row) => [row.title, row.opens, row.server, row.updatedAt])).toEqual([
      ['oven.zip', 'nowhere', 'Oven', null],
      ['Prices', 'preview', 'Oven', null],
      ['Baking list – Brötchen', 'preview', 'Oven', null],
    ])
  })

  it('stand once for the agents of both providers on it', async () => {
    write(there, 'list.md', '# Baking list\n')
    expect(await documents.show('bread', '~/list.md')).toMatchObject({ did: 'added' })
    expect(await documents.show('rolls', 'list.md')).toMatchObject({ did: 'again' })
    // The same path on this computer is another file.
    expect(await titles()).toEqual(['Baking list'])
  })

  it('stay listed while the server is away, and open again when it is back', async () => {
    write(there, 'list.md', '# Baking list\nrye\n')
    await documents.show('bread', 'list.md')
    const id = await theFirst()
    away(true)
    const why = 'ssh: connect to host oven port 22: timed out'
    expect(await titles()).toEqual(['Baking list'])
    expect(await documents.read(id)).toEqual({ ok: false, reason: 'server-unavailable', why })
    away(false)
    write(there, 'list.md', '# Baking list\nrye, spelt\n')
    expect(await documents.read(id)).toMatchObject({
      ok: true,
      text: '# Baking list\nrye, spelt\n',
    })
    unlinkSync(join(there, 'list.md'))
    expect(await documents.read(id)).toEqual({ ok: false, reason: 'gone' })
    write(there, 'list.md', '# Baking list\n')
    expect(await documents.read(id)).toMatchObject({ ok: true })
    expect(await documents.reveal(id)).toEqual({ ok: false, reason: 'on-a-server' })
  })

  it('bring every byte of a picture, and leave nothing here', async () => {
    const all = Buffer.concat([
      PNG,
      Buffer.from(Array.from({ length: 70_000 }, (_, at) => at % 256)),
    ])
    write(there, 'loaf.png', all)
    await documents.show('bread', 'loaf.png')
    const id = await theFirst()
    const drawn = await documents.draw(id)
    expect(drawn.ok && Buffer.from(drawn.bytes).equals(all)).toBe(true)
    expect(existsSync(join(shop, 'loaf.png'))).toBe(false)
  })

  it('are asked after once something happened there, however briefly, else seldom', async () => {
    const file = join(there, 'list.md')
    writeFileSync(file, '200 cups')
    await documents.show('bread', file, {})
    const { id } = (await documents.list())[0]!
    let { as } = (await documents.read(id)) as { as?: string }
    const asked = async (seconds: number, each = () => {}) => {
      const before = looksThere()
      const heard = []
      for (let second = 0; second < seconds; second += 1) {
        each()
        heard.push(await documents.now(id))
      }
      return { times: looksThere() - before, last: heard.at(-1) }
    }
    expect(await asked(50)).toMatchObject({ times: 0, last: { ok: true, as } })

    // An agent wrote it and was done, all between two looks.
    events += 3
    writeFileSync(file, '240 cups')
    utimesSync(file, 2_000, 2_000)
    const written = await asked(50)
    expect(written.times).toBe(1)
    expect(written.last).toMatchObject({ ok: true })
    expect(written.last).not.toMatchObject({ as })
    ;({ as } = (await documents.read(id)) as { as?: string })
    expect(await asked(50)).toMatchObject({ times: 0, last: { ok: true, as } })

    const working = await asked(20, () => (events += 1))
    expect(working.times).toBeGreaterThanOrEqual(3)
    expect(working.times).toBeLessThanOrEqual(5)
    away(true)
    expect((await asked(70)).last).toMatchObject({ ok: false, reason: 'server-unavailable' })
    away(false)
  })

  it('hand a page the files where it is there', async () => {
    const page = write(there, 'prices.html', '<img src="loaf.png">')
    write(there, 'loaf.png', 'a loaf')
    await documents.show('bread', 'prices.html')
    const id = await theFirst()
    const beside = async (name: string) => (await documents.beside(id, name))?.toString() ?? null
    expect(await beside(page)).toBe('<img src="loaf.png">')
    expect(await beside(join(there, 'loaf.png'))).toBe('a loaf')
    expect(await beside(join(there, 'missing.png'))).toBeNull()
  })

  it('leave a link to another page there to the preview, and open nothing here', async () => {
    const page = write(there, 'report.html', '<a href="week 2.html">Next week</a>')
    await documents.show('bread', page)
    const id = await theFirst()
    expect(documents.openBeside(id, join(there, 'week 2.html'))).toBe(true)
    expect(documents.openBeside(id, join(there, 'notes.md'))).toBe(false)
    expect([opened, shown]).toEqual([[], []])
  })

  it('fetch the pictures of a page a few at once, so that the server turns none away', async () => {
    const page = write(there, 'photos.html', '')
    const names = Array.from({ length: 24 }, (_, at) => `photo ${at}.png`)
    for (const name of names) write(there, name, name)
    await documents.show('bread', page)
    const id = await theFirst()
    // Like an ssh server: a connection is turned away while ten others are being made.
    writeFileSync(
      join(work, 'ssh'),
      readFileSync(join(work, 'ssh'), 'utf8').replace(
        'echo look',
        `mkdir -p "${work}/busy"; [ $(ls "${work}/busy" | wc -l) -lt 10 ] || exit 255
: > "${work}/busy/$$"; sleep 0.2; rm "${work}/busy/$$"
echo look`,
      ),
    )
    const got = await Promise.all(names.map((name) => documents.beside(id, join(there, name))))
    expect(got.map(String)).toEqual(names)
  })

  it('come from one server while another one keeps its pages waiting', async () => {
    const page = write(there, 'photos.html', 'photos')
    await documents.show('bread', page)
    const oven = servers.get('claude-oven')!
    const id = await theFirst()
    let answers = true
    const slow: DocumentServer['files'] = {
      look: oven.files.look,
      read: (path, most) => (answers ? oven.files.read(path, most) : new Promise(() => {})),
    }
    servers.set('claude-cellar', { host: 'cellar', name: 'Cellar', files: slow })
    conversations.set('wine', { cwd: there, server: 'claude-cellar' })
    store.create({
      id: 'wine',
      provider: 'codex',
      cwd: work,
      approvalMode: 'ask',
      profileId: 'default',
    })
    write(there, 'wine.html', 'wine')
    await documents.show('wine', 'wine.html')
    const cellar = (await documents.list()).find(({ name }) => name === 'wine.html')!
    answers = false
    for (let at = 0; at < 20; at += 1) void documents.beside(cellar.id, page)
    expect(String(await documents.beside(id, page))).toBe('photos')
  })

  it('are not said for a server that was removed, and are again once it is back', async () => {
    write(there, 'list.md', '# Baking list\n')
    await documents.show('bread', 'list.md')
    const oven = servers.get('claude-oven')!
    servers.delete('claude-oven')
    expect(await titles()).toEqual([])
    await documents.show('rolls', 'list.md')
    expect(await titles()).toEqual(['Baking list'])
    servers.set('claude-oven', oven)
    expect(await titles()).toEqual(['Baking list'])
  })

  it('say why nothing was shown: the server is away, or was removed', async () => {
    write(there, 'list.md', '# Baking list\n')
    away(true)
    expect(await documents.show('bread', 'list.md')).toEqual({
      did: 'not-shown',
      why: 'The server this conversation runs on cannot be reached just now, so nothing was shown. Make the same call again in a minute or two, and tell the person if it stays unreachable.',
    })
    away(false)
    servers.delete('claude-oven')
    expect(await documents.show('bread', 'list.md')).toEqual({
      did: 'not-shown',
      why: 'The server this conversation runs on was removed, so nothing on it can be shown.',
    })
    expect(personDocumentsIn(db).all()).toEqual([])
  })

  it('are not held up by an odd file beside them, or by one that may not be read', async () => {
    const files = documentsThere('oven', { program: join(work, 'ssh') })
    const good = write(there, 'list.md', '# Baking list\n', 7)
    const old = write(there, 'old.md', '# Old\n', -60)
    expect(await files.look([old, good])).toMatchObject([
      { path: old, updatedAt: -3_600_000 },
      { path: good, updatedAt: 420_000 },
    ])
    // A `stat` that answers nothing: the file was replaced while it was looked at.
    writeFileSync(join(there, 'stat'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    writeFileSync(
      join(work, 'ssh'),
      readFileSync(join(work, 'ssh'), 'utf8').replace('HOME=', `PATH="${there}:$PATH" HOME=`),
    )
    expect(await files.look([good, join(there, 'none.md')])).toEqual([
      { why: 'It could not be looked at just now.' },
      'gone',
    ])
    unlinkSync(join(there, 'stat'))
    await documents.show('bread', good)
    chmodSync(good, 0o000)
    // The superuser may read it all the same.
    if (process.getuid?.() !== 0)
      expect(await documents.read(await theFirst())).toEqual({
        ok: false,
        reason: 'not-readable-there',
      })
  })

  it('bring only the start of one that is too large, here and there', async () => {
    const large = Buffer.alloc(300_000, 'a')
    const onTheServer = write(there, 'large.md', large)
    const here = write(shop, 'large.md', large)
    const oven = documentsThere('oven', { program: join(work, 'ssh') })
    for (const [files, path] of [
      [oven, onTheServer],
      [documentsHere, here],
    ] as const) {
      const length = async (most: number) => {
        const read = await files.read(path, most)
        return typeof read === 'object' && 'head' in read ? [read.bytes, read.head.length] : read
      }
      expect(await length(300_000)).toEqual([300_000, 300_000])
      expect(await length(299_999)).toEqual([300_000, 65_536])
      expect(await length(1)).toEqual([300_000, 1])
    }
  })

  it('takes no path for a command', async () => {
    const name = 'x"; touch made; "$(touch made)`touch made`.md'
    write(there, name, '# Odd\n')
    expect(await documents.show('bread', name)).toEqual({ did: 'added', title: 'Odd' })
    expect(await documents.show('bread', 'a\nb.md')).toMatchObject({ did: 'not-shown' })
    expect(existsSync(join(there, 'made'))).toBe(false)
  })
})

/** What the workspace's list says of each: its title, form, what a press does, and its server. */
const rows = async () =>
  (await documents.list())
    .map((one) => [one.title, one.name, one.form, one.opens, one.server].join(' | '))
    .sort()

describe('a folder', () => {
  it('stands in Files by its name, and a press opens it in the file manager', async () => {
    mkdirSync(join(shop, 'photos'))
    expect(await documents.show('site', 'photos/')).toEqual({ did: 'added', title: 'photos' })
    expect(await documents.show('menu', join(shop, 'photos'))).toMatchObject({ did: 'again' })
    expect(await rows()).toEqual(['photos | photos | folder | folder | '])
    const id = await theFirst()
    expect(await documents.reveal(id)).toEqual({ ok: true })
    expect([opened.map((path) => resolve(path)), shown]).toEqual([[join(shop, 'photos')], []])
    expect(await documents.read(id)).toEqual({ ok: false, reason: 'gone' })
    expect(await documents.open(id)).toEqual({ ok: false, reason: 'not-here' })
  })

  it('that is a whole disk goes by its path', async () => {
    const disk = parse(shop).root
    expect(await documents.show('site', disk)).toEqual({ did: 'added', title: disk })
    expect(await rows()).toEqual([`${disk} | ${disk} | folder | folder | `])
  })

  it('that a program may open is only shown: nothing is ever started', async () => {
    for (const name of ['Oven Timer.app', 'prices.html', 'Shop.xcodeproj']) {
      mkdirSync(join(shop, name))
      await documents.show('site', name)
    }
    expect(await rows()).toEqual([
      'Oven Timer.app | Oven Timer.app | file | folder | ',
      'Shop.xcodeproj | Shop.xcodeproj | folder | folder | ',
      'prices.html | prices.html | folder | folder | ',
    ])
    for (const { id } of await documents.list()) {
      expect(await documents.open(id)).toEqual({ ok: false, reason: 'not-here' })
      expect(await documents.reveal(id)).toEqual({ ok: true })
    }
    expect(opened).toEqual([])
    expect(shown).toHaveLength(3)
  })

  it('that is a link to a program is only shown too', async () => {
    mkdirSync(join(shop, 'Oven Timer.app'))
    symlinkSync(join(shop, 'Oven Timer.app'), join(shop, 'photos'), 'junction')
    await documents.show('site', 'photos')
    expect(await documents.reveal(await theFirst())).toEqual({ ok: true })
    expect([opened, shown.length]).toEqual([[], 1])
  })

  it('leaves when it is deleted or a file takes its place, and comes back', async () => {
    const photos = join(shop, 'photos')
    mkdirSync(photos)
    await documents.show('site', 'photos')
    rmdirSync(photos)
    expect(await titles()).toEqual([])
    writeFileSync(photos, 'a file now')
    expect(await titles()).toEqual([])
    unlinkSync(photos)
    mkdirSync(photos)
    expect(await titles()).toEqual(['photos'])
  })

  it.skipIf(process.platform === 'win32')('is shown from a server too', async () => {
    mkdirSync(join(there, 'photos of bread'))
    expect(await documents.show('bread', '~/photos of bread')).toMatchObject({ did: 'added' })
    expect(await documents.show('rolls', 'photos of bread/')).toMatchObject({ did: 'again' })
    expect(await rows()).toEqual(['photos of bread | photos of bread | folder | nowhere | Oven'])
    expect(await documents.find('site', 'bread')).toMatchObject([
      { title: 'photos of bread', path: `${join(there, 'photos of bread')}/`, elsewhere: 'Oven' },
    ])
    write(there, 'list.md', '# Baking list\n')
    await documents.show('bread', 'list.md', { title: 'The list' })
    unlinkSync(join(there, 'list.md'))
    mkdirSync(join(there, 'list.md'))
    const list = (await documents.list()).find(({ title }) => title === 'The list')!
    expect(await documents.read(list.id)).toEqual({ ok: false, reason: 'gone' })
  })
})

describe('a web address', () => {
  it('stands in the answer alone, new the first time', async () => {
    const menu = 'https://bakery.example/menu?day=5#bread'
    expect(await documents.show('nowhere', menu)).toEqual({ did: 'again', title: menu })
    await documents.show('bread', 'HTTPS://Bakery.example/menu?day=5#bread', { title: 'The menu' })
    await documents.show('bread', menu, { words: 'Prices are in' })
    const line = {
      type: 'document_shown',
      document: null,
      path: menu,
      name: 'bakery.example',
      form: 'address',
      opens: 'browser',
      server: null,
      isNew: false,
    }
    expect(lines('nowhere')).toEqual([{ ...line, title: menu, isNew: true }])
    expect(lines('bread')).toEqual([
      { ...line, title: 'The menu' },
      { ...line, title: 'The menu', words: 'Prices are in' },
    ])
    expect(looksThere()).toBe(0)
    expect(await documents.list()).toEqual([])
    expect(await documents.find('bread', '')).toEqual([])
    expect(personDocumentsIn(db).all()).toEqual([])
  })

  it('of this computer is shown from here, and not from a server', async () => {
    for (const address of [
      'http://localhost:3000',
      'http://127.0.0.1:3000/a',
      'http://[::1]:3000',
    ]) {
      expect(await documents.show('bread', address)).toEqual({
        did: 'not-shown',
        why: `${address} only works on the server, so nothing was shown. Show an address the person can open, or the file itself.`,
      })
      expect(await documents.show('site', address)).toMatchObject({ did: 'again' })
    }
    expect(lines('bread')).toEqual([])
    expect(await documents.show('bread', 'http://localhost.example')).toMatchObject({
      did: 'again',
    })
  })

  it('is http or https, and complete', async () => {
    for (const address of ['file:///etc/hosts', 'ms-msdt://x', 'ssh://oven'])
      expect(await documents.show('site', address)).toEqual({
        did: 'not-shown',
        why: 'Only addresses that start with http or https can be shown, so nothing was shown. For a file or folder, give its path.',
      })
    expect(await documents.show('site', 'http://')).toEqual({
      did: 'not-shown',
      why: 'http:// is not a complete web address, so nothing was shown. Give the full address.',
    })
    expect(lines('site')).toEqual([])
  })
})

describe('the reminder of what was shown', () => {
  it('names the last three that are there, the latest first, as the agent writes their paths', async () => {
    expect(await documents.lately('site')).toEqual([])
    mkdirSync(join(shop, 'photos'))
    for (const name of ['a.md', 'b.md', 'c.md']) write(shop, name, name)
    const outside = write(work, 'plan.md', 'plan')
    for (const target of ['a.md', 'b.md', 'photos', 'c.md', outside])
      await documents.show('site', target)
    await documents.show('site', 'https://bakery.example')
    await documents.show('menu', 'b.md')
    await documents.show('site', 'a.md', { title: 'The menu', about: 'today’s prices' })
    const said = async (id = 'site') => (await documents.lately(id))?.map((one) => one.path)
    expect((await documents.lately('site'))?.[0]).toEqual({
      title: 'The menu',
      about: 'today’s prices',
      path: 'a.md',
    })
    expect(await said()).toEqual(['a.md', outside, 'c.md'])
    unlinkSync(outside)
    expect(await said()).toEqual(['a.md', 'c.md', `photos${sep}`])
    expect(await said('menu')).toEqual(['b.md'])
  })

  it.skipIf(process.platform === 'win32')('asks no server', async () => {
    write(there, 'list.md', '# Baking list\n')
    await documents.show('bread', 'list.md')
    unlinkSync(join(there, 'list.md'))
    away(true)
    const before = looksThere()
    expect(await documents.lately('bread')).toEqual([
      { title: 'Baking list', about: null, path: 'list.md' },
    ])
    expect(looksThere()).toBe(before)
  })
})

describe('what agents are told', () => {
  const host = () => ({
    personDocuments: documents,
    whatToCallTheConversation: () => 'Mira',
    nameByItsWork: (id: string) => `conversation W1 · ${id}`,
  })
  const show = async (conversation: string, args: Record<string, unknown>) =>
    (await createShowToPersonTool(host(), conversation).call(args)).text
  const find = async (conversation: string, words?: string) =>
    (await createFindShownTool(host(), conversation).call(words === undefined ? {} : { words }))
      .text

  it('says what became of a file, and where the ones shown are', async () => {
    const target = write(shop, 'progress.md', '# Website progress\n')
    expect(await find('site')).toBe('Nothing found.')
    expect(await show('site', { target, about: "what's\n next" })).toBe(
      'Shown and added to Files: Website progress.',
    )
    expect(await show('menu', { target, what_changed: 'Step 2 is done' })).toBe(
      'Shown: Website progress.',
    )
    expect(lines('menu')).toMatchObject([{ words: 'Step 2 is done', about: "what's next" }])
    const line = `Website progress — what's next — ${target} · shown by Mira in conversation W1 · `
    expect(await find('menu')).toContain(line)
    expect(await find('menu', 'NEXT progress')).toContain(line)
    expect(await find('menu', 'prices')).toBe('Nothing found.')
    const menu = 'https://bakery.example/menu'
    const link = { target: menu, title: 'The menu', about: 'today’s prices' }
    expect(await show('site', link)).toBe('Shown: The menu.')
    await show('menu', { target: menu })
    expect(lines('menu').at(-1)).toMatchObject({ title: 'The menu', about: 'today’s prices' })
    expect(await find('menu', 'prices')).toBe('Nothing found.')
    expect(await show('site', { target: 'none.md' })).toBe(
      `refused (resource-unreadable): There is nothing at ${join(shop, 'none.md')}, so nothing was shown. Save it first, or check the path.`,
    )
    expect(await show('site', {})).toContain('refused (malformed-request)')
    // As the agent hears it: nothing of the target is said again after the sentence.
    const refused = await createShowToPersonTool(host(), 'site').call({ target: 'none.md' })
    const heard = answerInWords(refused, { me: 'site', addressOf: (id) => id, readAt: 0 }).text
    expect(heard.split('none.md')).toHaveLength(2)
  })

  it.skipIf(process.platform === 'win32')('names the machine when it is another one', async () => {
    const here = write(shop, 'progress.md', '# Website progress\n')
    const list = write(there, 'list.md', '# Baking list\n')
    await show('site', { target: here })
    await show('bread', { target: list })
    expect(await find('site')).toContain(`Baking list — Oven: ${list} · shown by`)
    expect(await find('rolls')).toContain(`Baking list — ${list} · shown by`)
    expect(await find('rolls')).toContain(`Website progress — the person's computer: ${here} · `)
  })

  it.each(['/srv/shop/progress.md', 'C:\\shop\\progress.md'])(
    'says that a path is not what read_document takes: %s',
    async (path) => {
      const { readerInputs, readerFieldRefusal } = readerFields()
      const refusal = refuseResource('no-such-resource', { resource: path })
      const reading = createReadDocumentTool(
        { readResource: () => ({ ok: false, refusal }) },
        readerInputs,
        readerFieldRefusal,
      )
      expect((await reading.call({ resource: path })).text).toBe(
        'refused (no-such-resource): That is a file path, not a resource id. Open it with your own file tools.',
      )
      expect((await reading.call({ resource: 'res_none' })).text).toContain('check the id')
    },
  )
})
