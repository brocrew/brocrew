import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { personDocumentsIn } from '../src/main/database/sqlite/workspace/person-documents'
import { documentsThere } from '../src/main/remote-server/documents-there'
import { PersonDocuments, type DocumentServer } from '../src/main/runtime/person-documents'
import { refuseResource } from '../src/main/resources/resources'
import { createReadDocumentTool } from '../src/main/runtime/tool-families/documents'
import { readerFields } from '../src/main/runtime/tool-families/reader-inputs'
import {
  createAddDocumentTool,
  createFindDocumentsTool,
} from '../src/main/runtime/tool-families/person-documents'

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
let shown: string[]
/** The conversations there are, each with where it works. */
let conversations: Map<string, { cwd: string; server: string | null }>
let documents: PersonDocuments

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
  shown = []
  let now = 1_000
  documents = new PersonDocuments({
    store: () => personDocumentsIn(db),
    server: (connection) => servers.get(connection) ?? null,
    worksIn: (conversation) => conversations.get(conversation) ?? { cwd: '', server: null },
    idsOf: (conversation) => [conversation],
    conversationNow: (id) => (conversations.has(id) ? id : null),
    now: () => (now += 1_000),
    changed: () => (changes += 1),
    reveal: (path) => shown.push(path),
  })
})
afterEach(() => {
  db.close()
  rmSync(work, { recursive: true, force: true })
})

const write = (folder: string, name: string, text: string | Buffer, minute = 0): string => {
  const path = join(folder, name)
  writeFileSync(path, text)
  utimesSync(path, minute * 60, minute * 60)
  return path
}
const titles = async (conversation?: string) =>
  (
    await documents.list(
      conversation === undefined
        ? { scope: 'workspace', servers: true }
        : { scope: 'conversation', conversation, servers: true },
    )
  ).map(({ title }) => title)

describe('documents on this computer', () => {
  it('are none at first, and stand in both lists once an agent added one', async () => {
    expect(await titles()).toEqual([])
    write(shop, 'progress.md', '# Website progress\n', 5)
    expect(await documents.add('site', 'progress.md')).toEqual({
      did: 'added',
      title: 'Website progress',
    })
    expect(changes).toBe(1)
    const row = {
      id: expect.stringMatching(/^doc_[0-9a-f]{32}$/),
      title: 'Website progress',
      name: 'progress.md',
      form: 'markdown',
      updatedAt: 300_000,
      server: null,
      state: 'ready',
      conversation: 'site',
    }
    expect(await documents.list({ scope: 'workspace' })).toEqual([row])
    expect(await documents.list({ scope: 'conversation', conversation: 'site' })).toEqual([row])
    expect(await documents.list({ scope: 'conversation', conversation: 'menu' })).toEqual([])
  })

  it('take the title given, the page’s own, or the file name', async () => {
    write(shop, 'a.md', '# Its own\n')
    write(shop, 'b.html', '<title>Prices and opening hours</title>')
    write(shop, 'c.csv', 'bread,3\n')
    await documents.add('site', 'a.md', 'The one given')
    await documents.add('site', 'b.html')
    await documents.add('site', 'c.csv')
    expect((await titles()).sort()).toEqual(['Prices and opening hours', 'The one given', 'c.csv'])
  })

  it('stand once, whoever adds the file again and however its path is written', async () => {
    write(shop, 'progress.md', '# Website progress\n')
    symlinkSync(shop, join(work, 'the shop'))
    const [first, second] = await Promise.all([
      documents.add('site', 'progress.md'),
      documents.add('menu', join(work, 'the shop', '.', 'progress.md')),
    ])
    expect([first.did, second.did].sort()).toEqual(['added', 'already'])
    expect(await titles()).toEqual(['Website progress'])
    expect(changes).toBe(1)
  })

  it('leave with their file, and come back with it', async () => {
    const path = write(shop, 'progress.md', '# Website progress\n')
    await documents.add('site', path)
    renameSync(path, join(shop, 'moved.md'))
    expect(await titles()).toEqual([])
    const [id] = personDocumentsIn(db)
      .all()
      .map((row) => row.id)
    expect(await documents.read(id!)).toEqual({ ok: false, reason: 'gone' })
    expect(await documents.reveal(id!)).toEqual({ ok: false, reason: 'gone' })
    renameSync(join(shop, 'moved.md'), path)
    expect(await titles('site')).toEqual(['Website progress'])
  })

  it('stay in the workspace when the conversation is deleted', async () => {
    write(shop, 'progress.md', '# Website progress\n')
    await documents.add('site', 'progress.md')
    conversations.delete('site')
    expect(await documents.list({ scope: 'workspace' })).toMatchObject([
      { title: 'Website progress', conversation: null },
    ])
  })

  it('come last changed first, and open as they are now', async () => {
    write(shop, 'old.md', '# Old\n', 1)
    write(shop, 'new.md', '# New\n', 2)
    await documents.add('site', 'new.md')
    await documents.add('site', 'old.md')
    expect(await titles()).toEqual(['New', 'Old'])
    write(shop, 'old.md', '# Old\nThe menu is ready.\n', 3)
    expect(await titles()).toEqual(['Old', 'New'])
    const [{ id }] = (await documents.list({ scope: 'workspace' })) as [{ id: string }]
    expect(await documents.read(id)).toEqual({
      ok: true,
      resourceId: id,
      name: 'old.md',
      path: join(shop, 'old.md'),
      form: 'markdown',
      text: '# Old\nThe menu is ready.\n',
      bytes: 25,
    })
    expect(await documents.reveal(id)).toEqual({ ok: true })
    expect(shown).toEqual([join(shop, 'old.md')])
  })

  it('draw a picture, and only what is one', async () => {
    write(shop, 'loaf.png', PNG)
    write(shop, 'not.png', 'words')
    await documents.add('site', 'loaf.png')
    await documents.add('site', 'not.png')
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

  it('are not made of a folder or of nothing', async () => {
    mkdirSync(join(shop, 'folder'))
    for (const path of ['folder', 'none.md'])
      expect(await documents.add('site', path)).toEqual({
        did: 'not-added',
        why: `There is no file at ${join(shop, path)}, so nothing was added. Save it first, or check the path.`,
      })
    expect(personDocumentsIn(db).all()).toEqual([])
  })

  it('need a full path where a conversation has no folder', async () => {
    const path = write(shop, 'progress.md', '# Website progress\n')
    expect(await documents.add('nowhere', 'progress.md')).toEqual({
      did: 'not-added',
      why: 'This conversation has no folder, so nothing was added. Give the full path.',
    })
    expect(await documents.add('nowhere', path)).toMatchObject({ did: 'added' })
  })
})

describe.skipIf(process.platform === 'win32')('documents on a server', () => {
  it('are listed at once, and with their time when the server was asked', async () => {
    write(there, 'baking list.md', '# Baking list – Brötchen\n', 7)
    write(shop, 'progress.md', '# Website progress\n', 5)
    await documents.add('bread', 'baking list.md')
    await documents.add('site', 'progress.md')
    const before = looksThere()
    const atOnce = await documents.list({ scope: 'workspace' })
    expect(looksThere()).toBe(before)
    expect(atOnce.map(({ title, state, updatedAt }) => [title, state, updatedAt])).toEqual([
      ['Website progress', 'ready', 300_000],
      ['Baking list – Brötchen', 'asking', null],
    ])
    expect(await documents.list({ scope: 'workspace', servers: true })).toMatchObject([
      { title: 'Baking list – Brötchen', server: 'Oven', state: 'ready', updatedAt: 420_000 },
      { title: 'Website progress', server: null },
    ])
    expect(looksThere()).toBe(before + 1)
  })

  it('stand once for the agents of both providers on it', async () => {
    write(there, 'list.md', '# Baking list\n')
    expect(await documents.add('bread', '~/list.md')).toMatchObject({ did: 'added' })
    expect(await documents.add('rolls', 'list.md')).toMatchObject({ did: 'already' })
    // The same path on this computer is another file.
    expect(await titles()).toEqual(['Baking list'])
  })

  it('stay listed while the server is away, and open again when it is back', async () => {
    write(there, 'list.md', '# Baking list\nrye\n')
    await documents.add('bread', 'list.md')
    const [{ id }] = (await documents.list({ scope: 'workspace' })) as [{ id: string }]
    away(true)
    const why = 'ssh: connect to host oven port 22: timed out'
    expect(await documents.list({ scope: 'workspace', servers: true })).toMatchObject([
      { title: 'Baking list', state: 'unavailable', why },
    ])
    expect(await documents.read(id)).toEqual({ ok: false, reason: 'server-unavailable', why })
    away(false)
    write(there, 'list.md', '# Baking list\nrye, spelt\n')
    expect(await documents.read(id)).toMatchObject({
      ok: true,
      text: '# Baking list\nrye, spelt\n',
    })
    unlinkSync(join(there, 'list.md'))
    expect(await titles()).toEqual([])
    expect(await documents.read(id)).toEqual({ ok: false, reason: 'gone' })
    write(there, 'list.md', '# Baking list\n')
    expect(await titles()).toEqual(['Baking list'])
    expect(await documents.reveal(id)).toEqual({ ok: false, reason: 'on-a-server' })
  })

  it('bring every byte of a picture, and leave nothing here', async () => {
    const all = Buffer.concat([
      PNG,
      Buffer.from(Array.from({ length: 70_000 }, (_, at) => at % 256)),
    ])
    write(there, 'loaf.png', all)
    await documents.add('bread', 'loaf.png')
    const [{ id }] = (await documents.list({ scope: 'workspace' })) as [{ id: string }]
    const drawn = await documents.draw(id)
    expect(drawn.ok && Buffer.from(drawn.bytes).equals(all)).toBe(true)
    expect(existsSync(join(shop, 'loaf.png'))).toBe(false)
  })

  it('are not said for a server that was removed, and are again once it is back', async () => {
    write(there, 'list.md', '# Baking list\n')
    await documents.add('bread', 'list.md')
    const oven = servers.get('claude-oven')!
    servers.delete('claude-oven')
    expect(await titles()).toEqual([])
    await documents.add('rolls', 'list.md')
    expect(await titles()).toEqual(['Baking list'])
    servers.set('claude-oven', oven)
    expect(await titles()).toEqual(['Baking list'])
  })

  it('say why nothing was added: the server is away, or was removed', async () => {
    write(there, 'list.md', '# Baking list\n')
    away(true)
    expect(await documents.add('bread', 'list.md')).toEqual({
      did: 'not-added',
      why: 'The server this conversation runs on cannot be reached just now, so nothing was added. Make the same call again in a minute or two, and tell a person if it stays unreachable.',
    })
    away(false)
    servers.delete('claude-oven')
    expect(await documents.add('bread', 'list.md')).toEqual({
      did: 'not-added',
      why: "The server this conversation runs on was removed, so its files can't be added.",
    })
    expect(personDocumentsIn(db).all()).toEqual([])
  })

  it('takes no path for a command', async () => {
    const name = 'x"; touch made; "$(touch made)`touch made`.md'
    write(there, name, '# Odd\n')
    expect(await documents.add('bread', name)).toEqual({ did: 'added', title: 'Odd' })
    expect(await documents.add('bread', 'a\nb.md')).toMatchObject({ did: 'not-added' })
    expect(existsSync(join(there, 'made'))).toBe(false)
  })
})

describe('what agents are told', () => {
  const said = async (conversation: string, tool: 'add' | 'find', args: Record<string, unknown>) =>
    (
      await (tool === 'add' ? createAddDocumentTool : createFindDocumentsTool)(
        { personDocuments: documents },
        conversation,
      ).call(args)
    ).text

  it('says what became of a document, and where the ones there are', async () => {
    const path = write(shop, 'progress.md', '# Website progress\n')
    expect(await said('site', 'find', {})).toBe('No documents found.')
    expect(await said('site', 'add', { path })).toBe('Added to Files: Website progress.')
    expect(await said('menu', 'add', { path })).toBe(
      'Already in Files: Website progress. Edit that file.',
    )
    expect(await said('menu', 'find', { words: 'PROGRESS web' })).toBe(`Website progress — ${path}`)
    expect(await said('menu', 'find', { words: 'prices' })).toBe('No documents found.')
    expect(await said('site', 'add', { path: 'none.md' })).toBe(
      `refused (resource-unreadable): There is no file at ${join(shop, 'none.md')}, so nothing was added. Save it first, or check the path.`,
    )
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

  it.skipIf(process.platform === 'win32')('names the machine when it is another one', async () => {
    const here = write(shop, 'progress.md', '# Website progress\n', 2)
    const list = write(there, 'list.md', '# Baking list\n', 1)
    await documents.add('site', here)
    await documents.add('bread', list)
    expect(await said('site', 'find', {})).toBe(
      `Website progress — ${here}\nBaking list — Oven: ${list}`,
    )
    expect(await said('rolls', 'find', {})).toBe(
      `Website progress — the person's computer: ${here}\nBaking list — ${list}`,
    )
  })
})
