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
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { folderSize, packFolder, unpackFolder } from '../src/node/folder-archive'
import { windowsLinkType, type CopiedEntry } from '../src/node/folder-link-type'
import { runFolderTransfer } from '../src/server/folder-transfer'
import { Readable, Writable } from 'node:stream'
import { create, replace } from 'tar'
import { createHash } from 'node:crypto'
import { serverFiles } from '../src/main/remote-server/files'
import * as ssh from '../src/main/remote-server/ssh'
import { AFakeServer } from './lib/a-fake-server'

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

  it.skipIf(process.platform === 'win32')('omits a path the receiver cannot create', async () => {
    const deep = Array.from({ length: 20 }, () => 'a'.repeat(210)).join('/')
    await writeFile(join(source, 'rename'), 'omitted')
    await create({ cwd: source, file: archive, prefix: deep }, ['rename'])
    await writeFile(join(source, 'keep'), 'kept')
    await replace({ cwd: source, file: archive }, ['keep'])
    const copy = await unpackFolder(archive, into, 'Project')
    expect(copy.omitted).toEqual({ count: 1, names: [`${deep}/rename`] })
    expect(await readFile(join(copy.path, 'keep'), 'utf8')).toBe('kept')
  })

  it('reports an actual receiving-volume name collision without replacing the first file', async () => {
    await writeFile(join(source, 'first'), 'one')
    await create({ cwd: source, file: archive, prefix: 'Name' }, ['first'])
    await writeFile(join(source, 'second'), 'two')
    await replace({ cwd: source, file: archive, prefix: 'name' }, ['second'])
    const copy = await unpackFolder(archive, into, 'Project')
    expect(await readFile(join(copy.path, 'Name', 'first'), 'utf8')).toBe('one')
    const caseAliases = await stat(join(source, 'FIRST')).then(
      () => true,
      () => false,
    )
    expect(copy.omitted).toEqual(
      caseAliases ? { count: 1, names: ['name/second'] } : { count: 0, names: [] },
    )
    if (caseAliases) expect(await readdir(join(copy.path, 'Name'))).toEqual(['first'])
    else expect(await readFile(join(copy.path, 'name', 'second'), 'utf8')).toBe('two')
  })

  it.skipIf(process.platform !== 'linux')(
    'keeps paths that fit in the published folder',
    async () => {
      const id = 'abcdef0123456789abcdef0123456789'
      const name = 'Project'
      const { archive } = (await request({ op: 'reserve-upload', id })) as { archive: string }
      const prefix = join(root, 'files', `copy-${id}`, name)
      // Leave room for the file name at the receiver's actual path limit.
      const directories = Array.from({ length: 18 }, () => 'a'.repeat(210)).join('/')
      const tail = 'b'.repeat(4090 - Buffer.byteLength(join(prefix, directories, 'kept')) - 1)
      const deep = `${directories}/${tail}`
      await writeFile(join(source, 'kept'), 'whole')
      await create({ cwd: source, file: archive, prefix: deep }, ['kept'])

      const { path, omitted } = (await request({ op: 'unpack', id, name })) as Awaited<
        ReturnType<typeof unpackFolder>
      >
      expect(omitted.count).toBe(0)
      expect(await readFile(join(path, deep, 'kept'), 'utf8')).toBe('whole')
      await request({ op: 'release', id, direction: 'upload' })
    },
  )

  it('works out Windows link types from copied names, including chains', () => {
    const entries = new Map<string, CopiedEntry>([
      ['project', { kind: 'dir' }],
      ['project/notes', { kind: 'file' }],
      ['directory link', { target: 'project' }],
      ['second link', { target: 'directory link' }],
      ['project/cycle', { target: 'cycle' }],
    ] as const)
    expect(windowsLinkType(entries, 'a link', 'second link')).toBe('dir')
    expect(windowsLinkType(entries, 'a link', 'second link\\notes')).toBe('file')
    expect(windowsLinkType(entries, 'project/a link', '..\\directory link')).toBe('dir')
    expect(windowsLinkType(entries, 'a link', 'project/cycle')).toBeUndefined()
    expect(windowsLinkType(entries, 'a link', '../outside')).toBeUndefined()
    expect(windowsLinkType(entries, 'a link', 'directory link/missing')).toBeUndefined()
  })

  it('counts the new Windows link and every target link toward the traversal limit', () => {
    const entries = new Map<string, CopiedEntry>([
      ['project', { kind: 'dir' }],
      ['alias', { target: 'project' }],
    ])
    for (let number = 1; number <= 63; number++) {
      entries.set(`chain ${number}`, { target: number === 1 ? 'project' : `chain ${number - 1}` })
    }
    expect(windowsLinkType(entries, 'outer link', 'chain 62')).toBe('dir')
    expect(windowsLinkType(entries, 'outer link', 'chain 63')).toBeUndefined()
    expect(windowsLinkType(entries, 'outer link', 'alias/../'.repeat(62) + 'project')).toBe('dir')
    expect(
      windowsLinkType(entries, 'outer link', 'alias/../'.repeat(63) + 'project'),
    ).toBeUndefined()
  })

  it('reserves a private upload before accepting bytes and preserves the completed copy', async () => {
    const id = 'a1b2c3d4e5f67890a1b2c3d4e5f67890'
    const { archive } = (await request({ op: 'reserve-upload', id })) as { archive: string }
    if (process.platform !== 'win32') {
      expect((await stat(dirname(archive))).mode & 0o777).toBe(0o700)
    }
    await expect(request({ op: 'reserve-upload', id })).rejects.toMatchObject({ code: 'EEXIST' })
    await writeFile(join(source, 'file.txt'), 'content')
    await packFolder(source, archive)
    const { path } = (await request({ op: 'unpack', id, name: 'Project' })) as { path: string }
    await request({ op: 'release', id, direction: 'upload' })
    await expect(stat(archive)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(path, 'file.txt'), 'utf8')).toBe('content')
  })

  it.skipIf(process.platform === 'win32')(
    'clears interrupted archives and unpublished trees before copying again',
    async () => {
      const server = new AFakeServer()
      const id = '0123456789abcdef0123456789abcdef'
      const target = { host: 'folder-test', connection: 'c1', cwd: '/' }
      const folderTransfers = join(root, 'receipts')
      const scope = createHash('sha256')
        .update(JSON.stringify([target.host, target.connection]))
        .digest('hex')
      const abandoned = join(folderTransfers, scope, `upload-${id}`)
      const downloadId = 'fedcba9876543210fedcba9876543210'
      const halfExtracted = join(into, `work-${downloadId}`)
      const reserved = join(into, `copy-${downloadId}`)
      const { archive } = (await request({ op: 'reserve-upload', id })) as { archive: string }
      const link = vi
        .spyOn(ssh, 'runSsh')
        .mockImplementation(async (_host, _command, _seams, options) => {
          const answer = await request(JSON.parse(Buffer.from(options?.stdin ?? []).toString()))
          const stdout = JSON.stringify(answer) + '\n'
          return { code: 0, stdout, bytes: Buffer.from(stdout), stderr: '' }
        })
      try {
        // Both sides had already written bytes by the time the previous app exited.
        await mkdir(abandoned, { recursive: true })
        await writeFile(join(abandoned, 'folder.tar'), 'interrupted local bytes')
        await writeFile(archive, 'interrupted remote bytes')
        await mkdir(join(folderTransfers, scope, `download-${downloadId}`))
        await mkdir(halfExtracted)
        await mkdir(reserved)
        await writeFile(join(halfExtracted, 'incomplete'), 'some bytes')
        await writeFile(join(source, 'notes'), 'whole copy')

        const afterRestart = serverFiles(target, {
          folderLocations: { staging: folderTransfers, received: into },
          ssh: { sftpProgram: server.sftp },
        })
        const copy = await afterRestart.putFolder(source)

        expect(await readFile(join(copy.path, 'notes'), 'utf8')).toBe('whole copy')
        await expect(stat(archive)).rejects.toMatchObject({ code: 'ENOENT' })
        await expect(stat(abandoned)).rejects.toMatchObject({ code: 'ENOENT' })
        await expect(stat(halfExtracted)).rejects.toMatchObject({ code: 'ENOENT' })
        await expect(stat(reserved)).rejects.toMatchObject({ code: 'ENOENT' })
        expect(await readdir(join(folderTransfers, scope))).toEqual([])
      } finally {
        link.mockRestore()
        server.close()
      }
    },
  )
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
