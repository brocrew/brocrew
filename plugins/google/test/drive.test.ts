import fs from 'node:fs'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { ANA, boot, temporary } from './harness.js'
import { FakeGoogle, type FakeFile } from './fakeGoogle.js'

const when = '2026-12-01T10:00:00.000Z'
const file = (id: string, name: string, mimeType: string, bytes?: string): FakeFile => ({
  id,
  name,
  mimeType,
  parents: ['root'],
  bytes: bytes === undefined ? undefined : Buffer.from(bytes),
  modifiedTime: when,
})
const FOLDER = 'application/vnd.google-apps.folder'
async function drive(google = new FakeGoogle(), fetch: typeof google.fetch = google.fetch) {
  const f = await boot({ google, linked: [{ email: ANA }], deps: { fetch } })
  f.google
    .box(ANA)
    .files.push(
      file('d1', 'Club', FOLDER),
      file('d2', 'notes.txt', 'text/plain', 'rowing plan: Thursday'),
      file('d3', 'Plan', 'application/vnd.google-apps.document'),
      file('d4', 'Budget', 'application/vnd.google-apps.spreadsheet'),
      { ...file('d5', 'Minutes', 'text/plain', 'old'), parents: ['d1'] },
    )
  return f
}

it('searches by name and contents, quoting what is typed', async () => {
  const f = await drive()
  const found = await f.call('drive_search', { query: 'rowing' })
  expect(found.files.map((one: { id: string }) => one.id)).toEqual(['d2'])
  expect(found.files[0]).toMatchObject({
    name: 'notes.txt',
    type: 'text/plain',
    folder: false,
    bytes: 21,
    link: 'https://drive.invalid/d2',
  })
  await f.call('drive_search', { query: "ana's \\ plan" })
  expect(f.google.lastDriveQuery).toContain("name contains 'ana\\'s \\\\ plan'")
  expect(f.google.lastDriveQuery).toContain('trashed = false')
})

it('lists a folder, and My Drive when none is named', async () => {
  const f = await drive()
  expect((await f.call('drive_list')).files.map((one: { id: string }) => one.id)).toEqual([
    'd1',
    'd2',
    'd3',
    'd4',
  ])
  expect(
    (await f.call('drive_list', { folder: 'd1' })).files.map((one: { name: string }) => one.name),
  ).toEqual(['Minutes'])
  expect(await f.call('drive_get_file', { id: 'd1' })).toMatchObject({ name: 'Club', folder: true })
  expect(await f.refused('drive_get_file', { id: 'zzz' })).toBe(
    'Google refused (404): File not found: zzz',
  )
})

it('downloads a file to downloads; Google documents are exported', async () => {
  const f = await drive()
  const read = (saved: { saved: string }) => fs.readFileSync(saved.saved, 'utf8')
  const plain = await f.call('drive_download', { id: 'd2' })
  expect(path.dirname(plain.saved)).toBe(f.config.downloads)
  expect(path.basename(plain.saved)).toMatch(/^[0-9a-f]{8}_notes\.txt$/)
  expect([read(plain), plain.bytes]).toEqual(['rowing plan: Thursday', 21])
  const doc = await f.call('drive_download', { id: 'd3' })
  expect(path.basename(doc.saved)).toMatch(/_Plan\.txt$/)
  expect(read(doc)).toBe('exported Plan as text/plain')
  const sheet = await f.call('drive_download', { id: 'd4' })
  expect([path.extname(sheet.saved), read(sheet)]).toEqual(['.csv', 'exported Budget as text/csv'])
  const pdf = await f.call('drive_download', { id: 'd3', as: 'pdf' })
  expect([path.extname(pdf.saved), read(pdf)]).toEqual(['.pdf', 'exported Plan as application/pdf'])
  expect(await f.refused('drive_download', { id: 'd1' })).toBe('This is a folder. Use drive_list.')
  expect(await f.refused('drive_download', { id: 'd2', as: 'mp3' })).toContain(
    '"as" must be one of',
  )
})

it("closes Google's answer when the file cannot be made", async () => {
  const google = new FakeGoogle()
  const closed = vi.fn()
  const f = await drive(google, async (...request) =>
    String(request[0]).includes('alt=media')
      ? new Response(new ReadableStream({ cancel: closed }))
      : google.fetch(...request),
  )
  fs.rmSync(f.config.downloads, { recursive: true })
  await f.refused('drive_download', { id: 'd2' })
  await vi.waitFor(() => expect(closed).toHaveBeenCalled())
})

it('saves new files from text or from a file, and makes folders', async () => {
  const f = await drive()
  const text = await f.call('drive_save_file', { name: 'ideas.md', text: 'Café ☕ ideas' })
  expect(text).toMatchObject({ name: 'ideas.md', type: 'text/plain', parents: ['root'] })
  expect((await f.call('drive_download', { id: text.id })).bytes).toBe(
    Buffer.byteLength('Café ☕ ideas'),
  )
  expect(
    fs.readFileSync(path.join(f.config.downloads, fs.readdirSync(f.config.downloads)[0]), 'utf8'),
  ).toBe('Café ☕ ideas')

  const bytes = Buffer.from([0, 255, 254, 1, 13, 10, 13, 10, 200])
  const inside = path.join(temporary(), 'logo.png')
  fs.writeFileSync(inside, bytes)
  const folder = await f.call('drive_create_folder', { name: 'Reports', folder: 'd1' })
  expect(folder).toMatchObject({ name: 'Reports', folder: true, parents: ['d1'] })
  const saved = await f.call('drive_save_file', { file: inside, folder: folder.id })
  expect(saved).toMatchObject({ name: 'logo.png', type: 'image/png', parents: [folder.id] })
  expect(f.google.box(ANA).files.find((one) => one.id === saved.id)!.bytes).toEqual(bytes)
})

it('refuses a missing file, or both text and file', async () => {
  const f = await drive()
  const missing = path.join(temporary(), 'nope.txt')
  expect(await f.refused('drive_save_file', { file: missing })).toBe('File not found.')
  expect(await f.refused('drive_save_file', { name: 'x' })).toBe(
    'invalid arguments: give either "text" or "file"',
  )
  expect(await f.refused('drive_save_file', { text: 'a', file: missing })).toBe(
    'invalid arguments: give either "text" or "file"',
  )
  expect(f.google.box(ANA).files).toHaveLength(5)
})

it('has no tool that deletes, changes or shares a Drive file', async () => {
  const f = await drive()
  const names = (await f.client.listTools()).tools
    .map((one) => one.name)
    .filter((name) => name.startsWith('drive_'))
  expect(names.sort()).toEqual([
    'drive_create_folder',
    'drive_download',
    'drive_get_file',
    'drive_list',
    'drive_save_file',
    'drive_search',
  ])
})

it('reads back what it saved with only the save permission', async () => {
  const f = await boot({ linked: [{ email: ANA, caps: ['drive-save'] }] })
  const saved = await f.call('drive_save_file', { name: 'note.txt', text: 'kept' })
  expect((await f.call('drive_get_file', { id: saved.id })).name).toBe('note.txt')
  const got = await f.call('drive_download', { id: saved.id })
  expect(fs.readFileSync(got.saved, 'utf8')).toBe('kept')
  expect((await f.call('drive_list')).files.map((one: { id: string }) => one.id)).toContain(
    saved.id,
  )
})

it('saves a big file by streaming it, and again after Google asks for a fresh token', async () => {
  const f = await drive()
  const big = path.join(temporary(), 'big.bin')
  const bytes = Buffer.alloc(3 * 1024 * 1024)
  for (let i = 0; i < bytes.length; i += 4096) bytes.writeUInt32LE(i, i)
  fs.writeFileSync(big, bytes)
  const first = await f.call('drive_save_file', { file: big })
  f.google.expireAccessTokens()
  const second = await f.call('drive_save_file', { file: big, name: 'again.bin' })
  const stored = (id: string) => f.google.box(ANA).files.find((one) => one.id === id)!.bytes
  expect(stored(first.id)!.equals(bytes)).toBe(true)
  expect(stored(second.id)!.equals(bytes)).toBe(true)
  expect(f.google.streamed).toHaveLength(2)
  for (const one of f.google.streamed) expect(one.declared).toBe(one.received)
})
