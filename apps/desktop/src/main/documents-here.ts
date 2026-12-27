import { constants } from 'node:fs'
import { lstat, open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { errorMessage } from '@brobot2/runtime/wire-values'

/** A file or folder as it stands: its full path, a folder's with a separator at its end. */
export interface Standing {
  readonly path: string
  readonly updatedAt: number
  readonly bytes: number
}

/** `gone`: neither is there. `why`: it could not be looked at, which does not say that it is gone. */
export type Looked = Standing | 'gone' | { readonly why: string }

export const isStanding = (found: Looked): found is Standing =>
  typeof found === 'object' && 'path' in found

/** Of a file that is larger than what is asked for, only the start is read: enough for its title. */
export const START_OF_A_LARGER_FILE = 65_536

/** This computer, or one server: where a document's file is looked at and read. */
export interface DocumentPlace {
  /** What each path names now. A server that can't be reached throws. */
  look(paths: readonly string[]): Promise<readonly Looked[]>
  /** The file as it is now, whole when it has at most `most` bytes, else only its start. */
  read(
    path: string,
    most: number,
  ): Promise<(Standing & { readonly head: Buffer }) | Exclude<Looked, Standing>>
  /**
   * The whole file as it is now, without holding it in memory: `bytes` of it, or an error on the way
   * when it can't be read to its end. A server that can't be reached throws.
   */
  send(path: string): Promise<(Standing & { readonly body: Readable }) | Exclude<Looked, Standing>>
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
    if (!found.isFile() && !found.isDirectory()) return 'gone'
    const full = await fullPathOf(path)
    return {
      path: found.isDirectory() && !full.endsWith(sep) ? full + sep : full,
      updatedAt: found.mtimeMs,
      bytes: found.size,
    }
  } catch (error) {
    return notThere(error)
  }
}

export const documentsHere: DocumentPlace = {
  look: (paths) => Promise.all(paths.map(look)),
  async read(path, most) {
    const found = await look(path)
    if (!isStanding(found)) return found
    if (found.path.endsWith(sep)) return 'gone'
    try {
      const file = await open(path, constants.O_RDONLY)
      try {
        const wanted = found.bytes > most ? Math.min(most, START_OF_A_LARGER_FILE) : found.bytes
        const head = Buffer.alloc(wanted)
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
  async send(path) {
    const found = await look(path)
    if (!isStanding(found)) return found
    if (found.path.endsWith(sep)) return 'gone'
    if (found.bytes === 0) return { ...found, body: Readable.from([]) }
    try {
      const file = await open(path, constants.O_RDONLY)
      return { ...found, body: file.createReadStream({ end: found.bytes - 1 }) }
    } catch (error) {
      return notThere(error)
    }
  },
}
