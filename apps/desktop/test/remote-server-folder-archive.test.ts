import {
  mkdtemp,
  mkdir,
  readFile,
  readlink,
  readdir,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { folderSize, packFolder, unpackFolder } from '../src/main/remote-server/folder-archive'
import { runFolderTransfer } from '../src/server/folder-transfer'
import { Readable, Writable } from 'node:stream'

let root: string
let source: string
let into: string
let archive: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'brocrew-folder-test-'))
  source = join(root, 'src')
  into = join(root, 'copies')
  archive = join(root, 'test.tar')
  await mkdir(source)
  await mkdir(into)
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('a folder in transit', () => {
  it('keeps empty directories, Unicode and spaces, and gives a repeated name its own place', async () => {
    await mkdir(join(source, 'empty'))
    await mkdir(join(source, 'sous dossier'))
    await writeFile(join(source, 'sous dossier', 'résumé.txt'), 'the whole file')
    expect(await packFolder(source, archive)).toEqual({ count: 0, names: [] })
    const first = await unpackFolder(archive, into, 'Project')
    const second = await unpackFolder(archive, into, 'Project')
    expect(first.omitted.count).toBe(0)
    expect(first.path).not.toBe(second.path)
    expect(await readdir(join(first.path, 'empty'))).toEqual([])
    expect(await readFile(join(second.path, 'sous dossier', 'résumé.txt'), 'utf8')).toBe(
      'the whole file',
    )
  })

  it.skipIf(process.platform === 'win32')(
    'copies the outside link itself and preserves a script executable bit',
    async () => {
      await writeFile(join(root, 'outside'), 'outside words')
      await symlink('../outside', join(source, 'a link'))
      await writeFile(join(source, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 })
      expect(await folderSize(source)).toEqual({ files: 1, bytes: 10 })
      await packFolder(source, archive)
      const copy = await unpackFolder(archive, into, 'Project')
      expect(copy.omitted.count).toBe(0)
      expect(await readlink(join(copy.path, 'a link'))).toBe('../outside')
      expect((await stat(join(copy.path, 'run.sh'))).mode & 0o100).toBe(0o100)
      expect((await readdir(copy.path)).sort()).toEqual(['a link', 'run.sh'])
    },
  )

  it.skipIf(process.platform === 'win32')(
    'leaves a socket out and copies the rest of the tree',
    async () => {
      await writeFile(join(source, 'notes'), 'safe to copy')
      const socket = createServer()
      await new Promise<void>((resolve, reject) => {
        socket.once('error', reject)
        socket.listen(join(source, 'a socket'), resolve)
      })
      try {
        expect(await packFolder(source, archive)).toEqual({ count: 1, names: ['a socket'] })
        const copy = await unpackFolder(archive, into, 'Project')
        expect(await readdir(copy.path)).toEqual(['notes'])
      } finally {
        await new Promise<void>((resolve, reject) => {
          socket.close((error) => (error ? reject(error) : resolve()))
        })
      }
    },
  )

  it('removes the receiver staging folder when the archive is cut short', async () => {
    await writeFile(join(source, 'lost in transit'), Buffer.alloc(4096, 42))
    await packFolder(source, archive)
    await truncate(archive, 1024)
    await expect(unpackFolder(archive, into, 'Project')).rejects.toThrow()
    expect(await readdir(into)).toEqual([])
    expect(await stat(join(source, 'lost in transit'))).toMatchObject({ size: 4096 })
  })

  it('uses the server staging and returns the completed upload path', async () => {
    const upload = join(root, 'files', 'a1b2c3d4e5f6')
    await mkdir(upload, { recursive: true })
    await writeFile(join(source, 'file.txt'), 'content')
    const archive = join(upload, 'folder.tar')
    await packFolder(source, archive)
    const { path } = (await request({ op: 'unpack', archive, name: 'Project' })) as { path: string }
    await expect(stat(archive)).rejects.toMatchObject({ code: 'ENOENT' })
    await request({ op: 'release', transfers: [{ id: 'a1b2c3d4e5f6', direction: 'upload' }] })
    expect(await readFile(join(path, 'file.txt'), 'utf8')).toBe('content')
  })
})

async function request(payload: object): Promise<unknown> {
  let output = ''
  await runFolderTransfer(
    root,
    Readable.from([JSON.stringify(payload)]),
    new Writable({
      write(chunk, _encoding, done) {
        output += chunk.toString()
        done()
      },
    }),
  )
  return JSON.parse(output) as unknown
}
