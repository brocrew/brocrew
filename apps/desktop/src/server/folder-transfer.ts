import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { text } from 'node:stream/consumers'
import type { Readable, Writable } from 'node:stream'
import { z } from 'zod'
import { folderSize, packFolder, unpackFolder } from '../main/remote-server/folder-archive'

const request = z.discriminatedUnion('op', [
  z.object({ op: z.literal('pack'), source: z.string() }),
  z.object({ op: z.literal('size'), source: z.string() }),
  z.object({ op: z.literal('unpack'), archive: z.string(), name: z.string() }),
  z.object({ op: z.literal('release'), staging: z.string().regex(/^brocrew-folder-[a-z0-9]+$/i) }),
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
      const staging = await mkdtemp(join(downloads, 'brocrew-folder-'))
      const archive = join(staging, 'folder.tar')
      try {
        const omitted = await packFolder(command.source, archive)
        result = { archive, staging: basename(staging), name: basename(command.source), omitted }
      } catch (error) {
        await rm(staging, { recursive: true, force: true }).catch(() => {})
        throw error
      }
      break
    }
    case 'unpack': {
      const archive = command.archive
      if (!/^[a-f0-9]{12}\/folder\.tar$/u.test(relative(join(root, 'files'), archive).split(sep).join('/')))
        throw new Error('The uploaded folder archive is not in its transfer directory.')
      try {
        result = await unpackFolder(archive, dirname(archive), command.name)
      } finally {
        await rm(archive, { force: true }).catch(() => {})
      }
      break
    }
    case 'release':
      await rm(join(downloads, command.staging), { recursive: true, force: true })
      result = null
  }
  stdout.write(JSON.stringify(result) + '\n')
}
