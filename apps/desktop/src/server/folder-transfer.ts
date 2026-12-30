import { chmod, lstat, mkdir, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { text } from 'node:stream/consumers'
import type { Readable, Writable } from 'node:stream'
import { z } from 'zod'
import { clearUnpackedFolder, folderSize, packFolder, unpackFolder } from '../node/folder-archive'

const id = z.string().regex(/^[a-f0-9]{32}$/u)
const direction = z.enum(['upload', 'download'])

const request = z.discriminatedUnion('op', [
  z.object({ op: z.literal('reserve-upload'), id }),
  z.object({ op: z.literal('pack'), source: z.string(), id }),
  z.object({ op: z.literal('size'), source: z.string() }),
  z.object({ op: z.literal('unpack'), id, name: z.string() }),
  z.object({ op: z.literal('release'), id, direction }),
])

async function privateStage(root: string, name: string): Promise<string> {
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (!(await lstat(root)).isDirectory()) throw new Error('Folder staging must be a directory.')
  await chmod(root, 0o700)
  const staging = join(root, name)
  await mkdir(staging, { mode: 0o700 })
  return staging
}

/** The folder steps on the same SSH connection that copies the archive bytes with SFTP. */
export async function runFolderTransfer(root: string, stdin: Readable, stdout: Writable) {
  const command = request.parse(JSON.parse(await text(stdin)))
  const stages = join(root, 'folder-staging')
  const copies = join(root, 'files')
  let result: unknown
  switch (command.op) {
    case 'size':
      result = await folderSize(command.source)
      break
    case 'reserve-upload': {
      const staging = await privateStage(stages, `upload-${command.id}`)
      result = { archive: join(staging, 'folder.tar') }
      break
    }
    case 'pack': {
      const staging = await privateStage(stages, `download-${command.id}`)
      const archive = join(staging, 'folder.tar')
      const omitted = await packFolder(command.source, archive)
      result = { archive, name: basename(command.source), omitted }
      break
    }
    case 'unpack':
      await mkdir(copies, { recursive: true })
      result = await unpackFolder(
        join(stages, `upload-${command.id}`, 'folder.tar'),
        copies,
        command.name,
        command.id,
      )
      break
    case 'release':
      await rm(join(stages, `${command.direction}-${command.id}`), { recursive: true, force: true })
      if (command.direction === 'upload') await clearUnpackedFolder(copies, command.id)
      result = null
  }
  stdout.write(JSON.stringify(result) + '\n')
}
