import { mkdir, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { text } from 'node:stream/consumers'
import type { Readable, Writable } from 'node:stream'
import { z } from 'zod'
import { folderSize, packFolder, unpackFolder } from '../main/remote-server/folder-archive'

const id = z.string().regex(/^[a-f0-9]{12}$/u)
const cleanup = z.object({ id, direction: z.enum(['upload', 'download']) })

const request = z.discriminatedUnion('op', [
  z.object({ op: z.literal('pack'), source: z.string(), id }),
  z.object({ op: z.literal('size'), source: z.string() }),
  z.object({ op: z.literal('unpack'), archive: z.string(), name: z.string() }),
  z.object({ op: z.literal('release'), transfers: z.array(cleanup) }),
])

/** The folder steps on the same SSH connection that copies the archive bytes with SFTP. */
export async function runFolderTransfer(root: string, stdin: Readable, stdout: Writable) {
  const command = request.parse(JSON.parse(await text(stdin)))
  const downloads = join(root, 'folder-downloads')
  let result: unknown
  switch (command.op) {
    case 'size':
      result = await folderSize(command.source)
      break
    case 'pack': {
      await mkdir(downloads, { recursive: true, mode: 0o700 })
      const staging = join(downloads, command.id)
      await mkdir(staging, { mode: 0o700 })
      const archive = join(staging, 'folder.tar')
      try {
        const omitted = await packFolder(command.source, archive)
        result = { archive, name: basename(command.source), omitted }
      } catch (error) {
        await rm(staging, { recursive: true, force: true }).catch(() => {})
        throw error
      }
      break
    }
    case 'unpack': {
      const archive = command.archive
      if (
        !/^[a-f0-9]{12}\/folder\.tar$/u.test(
          relative(join(root, 'files'), archive).split(sep).join('/'),
        )
      )
        throw new Error('The uploaded folder archive is not in its transfer directory.')
      try {
        result = await unpackFolder(archive, dirname(archive), command.name)
      } finally {
        await rm(archive, { force: true }).catch(() => {})
      }
      break
    }
    case 'release':
      for (const transfer of command.transfers) {
        if (transfer.direction === 'download') {
          await rm(join(downloads, transfer.id), { recursive: true, force: true })
        } else {
          // A successful unpack may already have put a folder beside the archive.
          await rm(join(root, 'files', transfer.id, 'folder.tar'), { force: true })
        }
      }
      result = null
  }
  stdout.write(JSON.stringify(result) + '\n')
}
