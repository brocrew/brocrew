import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { deleteVerdict } from '../src/main/delete-workspace'
import { pollFolder } from '../src/main/folder-poll'
import { resolveMessagePaths, THIS_COMPUTER } from '../src/main/message-paths'
import {
  keepResource,
  readOfferedFile,
  resolveResource,
  sha256Hex,
} from '../src/main/resources/resources'
import { classifyHandedPath } from '../src/main/runtime/handed-path'

// In plain Node these pass either way. Electron shows an archive as a folder and keeps it open, and
// on Windows its recursive `rmSync` refuses a read-only file.
let root: string
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'an-electron-app-')))
})
afterEach(async () => {
  // Electron's own delete can't take an archive away either.
  process.noAsar = true
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  process.noAsar = false
})

/** The archive every Electron app has, holding one file. */
function anArchive(at: string): { path: string; bytes: Buffer } {
  const body = Buffer.from('console.log(1)')
  const json = Buffer.from(
    JSON.stringify({ files: { 'main.js': { size: body.length, offset: '0' } } }),
  )
  const filled = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4)])
  const number = (value: number) => {
    const four = Buffer.alloc(4)
    four.writeUInt32LE(value)
    return four
  }
  const header = Buffer.concat([number(4 + filled.length), number(json.length), filled])
  const bytes = Buffer.concat([number(4), number(header.length), header, body])
  mkdirSync(dirname(at), { recursive: true })
  // Electron opens a path that ends in `.asar` as an archive, so it gets its name from outside.
  writeFileSync(`${at}.made`, bytes)
  elsewhere(`fs.renameSync(process.argv[1] + '.made', process.argv[1])`, at)
  return { path: at, bytes }
}

/** Runs one line in a program of its own, without Electron's view of archives. */
function elsewhere(line: string, path: string): string {
  return execFileSync(
    process.execPath,
    ['-e', `process.noAsar = true; const fs = require('node:fs'); ${line}`, path],
    { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
  ).trim()
}
/** Whether another program may still delete it, which Windows refuses while it is held open. */
const canBeDeleted = (path: string): void => {
  elsewhere('fs.unlinkSync(process.argv[1])', path)
}

it('deletes a workspace that holds an Electron app', async () => {
  const folder = join(root, 'try')
  for (const one of ['this', 'default', 'home', 'cwd']) mkdirSync(join(root, one))
  mkdirSync(join(folder, 'brobot-workspace'), { recursive: true })
  writeFileSync(join(folder, 'brobot2.sqlite'), 'x'.repeat(100))
  const { path, bytes } = anArchive(join(folder, 'brobot-workspace', 'recipes', 'default_app.asar'))
  const verdict = await deleteVerdict(folder, {
    listed: [folder],
    thisOne: join(root, 'this'),
    defaultFolder: join(root, 'default'),
    home: join(root, 'home'),
    env: {},
    cwd: join(root, 'cwd'),
    platform: process.platform,
    ask: async () => 'closed',
    outOfReach: () => null,
  })
  expect(verdict).toMatchObject({ ok: true, files: 2, bytes: 100 + bytes.length })
  canBeDeleted(path)
})

it('links an archive named in a message as a file, and lets go of it', async () => {
  const { path } = anArchive(join(root, 'dist', 'resources', 'app.asar'))
  const [link] = await resolveMessagePaths([path], root, THIS_COMPUTER, { mayOpen: true })
  expect(link).toMatchObject({ found: true, kind: 'file' })
  canBeDeleted(path)
})

it('attaches an archive as a file, and lets go of it', async () => {
  const { path } = anArchive(join(root, 'dist', 'app.asar'))
  expect(await classifyHandedPath(path, root)).toMatchObject({ handed: { kind: 'file' } })
  canBeDeleted(path)
})

/** Hands over a file as an agent does, and answers where it is kept. */
function handOver(path: string): string {
  const placed = resolveResource(root, path)
  if (!placed.ok) throw new Error('not placed')
  const read = readOfferedFile(placed.realPath)
  if (!read.ok) throw new Error('not read')
  const sha256 = sha256Hex(read.bytes)
  expect(keepResource(join(root, 'kept'), { ...read, sha256 })).toEqual({ ok: true, created: true })
  expect(readdirSync(join(root, 'kept', sha256))).toEqual([read.name])
  return join(root, 'kept', sha256, read.name)
}

it('hands over an archive with its own bytes', () => {
  const { path, bytes } = anArchive(join(root, 'dist', 'app.asar'))
  const kept = handOver(path)
  expect(elsewhere(`console.log(fs.readFileSync(process.argv[1]).toString('base64'))`, kept)).toBe(
    bytes.toString('base64'),
  )
  canBeDeleted(path)
})

it('hands over a read-only file, and leaves it as it was', () => {
  const path = join(root, 'recipe.txt')
  writeFileSync(path, 'bread')
  chmodSync(path, 0o444)
  expect(readFileSync(handOver(path), 'utf8')).toBe('bread')
  expect(readFileSync(path, 'utf8')).toBe('bread')
  expect(statSync(path).mode & 0o222).toBe(0)
})

it('watches a folder without holding an archive in it open', async () => {
  const { path } = anArchive(join(root, 'baking', 'app.asar'))
  const changed = vi.fn()
  const stop = pollFolder(root, true, changed, { everyMs: 20 })
  await new Promise((later) => setTimeout(later, 500))
  canBeDeleted(path)
  await vi.waitFor(() => expect(changed).toHaveBeenCalled(), { timeout: 10_000 })
  stop()
})
