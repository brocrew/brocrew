import { constants } from 'node:fs'
import { lstat, open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { errorMessage } from '@brobot2/runtime/wire-values'

/** A file as it stands: its full path, and what it is now. */
export interface Standing {
  readonly path: string
  readonly updatedAt: number
  readonly bytes: number
}

/** `gone`: nothing is there. `folder`: something else than a file is. `why`: it could not be looked at, which does not say that it is gone. */
export type Looked = Standing | 'gone' | 'folder' | { readonly why: string }

export const isStanding = (found: Looked): found is Standing =>
  typeof found === 'object' && 'path' in found

/** This computer, or one server: where a document's file is looked at and read. */
export interface DocumentPlace {
  /** What each path names now. A server that can't be reached throws. */
  look(paths: readonly string[]): Promise<readonly Looked[]>
  /** The file's first `most` bytes as they are now. */
  read(
    path: string,
    most: number,
  ): Promise<(Standing & { readonly head: Buffer }) | Exclude<Looked, Standing>>
}

const notThere = (error: unknown): Exclude<Looked, Standing> =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')
    ? 'gone'
    : { why: errorMessage(error) }

/** The file's own full path. A link in the last place is kept: it is the name that was given. */
async function fullPathOf(path: string): Promise<string> {
  const full = resolve(path)
  return (await lstat(full)).isSymbolicLink()
    ? join(await realpath(dirname(full)), basename(full))
    : realpath(full)
}

async function look(path: string): Promise<Looked> {
  try {
    const found = await stat(path)
    if (!found.isFile()) return 'folder'
    return { path: await fullPathOf(path), updatedAt: found.mtimeMs, bytes: found.size }
  } catch (error) {
    return notThere(error)
  }
}

export const documentsHere: DocumentPlace = {
  look: (paths) => Promise.all(paths.map(look)),
  async read(path, most) {
    const found = await look(path)
    if (!isStanding(found)) return found
    try {
      const file = await open(path, constants.O_RDONLY)
      try {
        const head = Buffer.alloc(Math.min(found.bytes, most))
        let filled = 0
        while (filled < head.length) {
          const { bytesRead } = await file.read(head, filled, head.length - filled, filled)
          if (bytesRead === 0) break
          filled += bytesRead
        }
        return { ...found, head: head.subarray(0, filled) }
      } finally {
        await file.close()
      }
    } catch (error) {
      return notThere(error)
    }
  },
}
