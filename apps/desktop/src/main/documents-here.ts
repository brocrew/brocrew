import { constants } from 'node:fs'
import { lstat, open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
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
}

const notThere = (error: unknown): Exclude<Looked, Standing> =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')
    ? 'gone'
    : { why: errorMessage(error) }

/** A mounted drive can leave a file lookup waiting inside the OS. */
const LOOK_LIMIT_MS = 1_000
const LOOKS_AT_ONCE = 16
const LOOK_TIMED_OUT = { why: 'It could not be looked at just now.' }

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

// A timeout does not cancel stat. Reuse the answer until that native lookup actually ends.
const looking = new Map<string, Promise<Looked>>()

function lookInTime(path: string): Promise<Looked> {
  const pending = looking.get(path)
  if (pending !== undefined) return pending
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<Looked>((answer) => {
    timer = setTimeout(answer, LOOK_LIMIT_MS, LOOK_TIMED_OUT).unref()
  })
  const lookup = look(path).finally(() => {
    clearTimeout(timer)
    looking.delete(path)
  })
  const answer = Promise.race([lookup, deadline])
  looking.set(path, answer)
  return answer
}

export const documentsHere: DocumentPlace = {
  async look(paths) {
    const found = new Array<Looked>(paths.length)
    let next = 0
    async function takeLooks() {
      while (next < paths.length) {
        const index = next++
        found[index] = await lookInTime(paths[index]!)
      }
    }
    await Promise.all(Array.from({ length: Math.min(LOOKS_AT_ONCE, paths.length) }, takeLooks))
    return found
  },
  async read(path, most) {
    const found = await lookInTime(path)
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
}
