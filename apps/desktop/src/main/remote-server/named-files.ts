import { posix } from 'node:path'
import type { FolderSize } from '../../shared/runtime-ipc-parts/resources'
import type { ProviderConnection } from '@brobot2/shared'
import { serverFiles, type BroughtFile, type FolderCopy, type FolderLocations } from './files'
import { asALine, askServer, FROM_HOME, type SshSeams } from './ssh'

/** Reads one path a line and answers with its kind and full path, or with an empty line. */
const LOOK =
  `while IFS= read -r p; do ${FROM_HOME}; ` +
  'if [ -f "$p" ]; then printf "f %s\\n" "$p"; ' +
  'elif [ -d "$p" ]; then printf "d %s\\n" "$p"; else echo; fi; done'

type FoundPath = { readonly path: string; readonly kind: 'file' | 'folder' }
type Found = readonly (FoundPath | null)[]

async function look(host: string, paths: readonly string[], ssh: SshSeams): Promise<Found> {
  const lines = (await askServer(host, LOOK, paths, ssh)).toString('utf8').split('\n')
  return paths.map((_, at) => {
    const line = lines[at]
    if (line?.startsWith('f ')) return { path: line.slice(2), kind: 'file' }
    if (line?.startsWith('d ')) return { path: line.slice(2), kind: 'folder' }
    return null
  })
}

/** For each server: what is asked while a look is out, which the next one answers together. */
const next = new Map<string, { readonly paths: string[]; readonly answer: Promise<Found> }>()
const out = new Map<string, Promise<unknown>>()

/**
 * The files of a server that texts of a conversation there name: the full path of each, or null
 * where there is none. One look at a time, however many messages ask. Throws while the server
 * can't be reached.
 */
export async function namedEntries(
  host: string,
  cwd: string,
  texts: readonly string[],
  ssh: SshSeams = {},
): Promise<Found> {
  let round = next.get(host)
  if (round === undefined) {
    const paths: string[] = []
    const before = out.get(host) ?? Promise.resolve()
    const answer = before
      .catch(() => {})
      .then(() => {
        next.delete(host)
        return look(host, paths, ssh)
      })
    round = { paths, answer }
    next.set(host, round)
    out.set(host, answer)
  }
  const from = round.paths.length
  for (const text of texts) {
    const path = asALine(posix.normalize(text.trim()))
    round.paths.push(/^(\/|~\/)/.test(path) || path === '' ? path : posix.join(cwd, path))
  }
  return (await round.answer).slice(from, from + texts.length)
}

export async function namedFiles(
  host: string,
  cwd: string,
  texts: readonly string[],
  ssh: SshSeams = {},
): Promise<readonly (string | null)[]> {
  return (await namedEntries(host, cwd, texts, ssh)).map((entry) =>
    entry?.kind === 'file' ? entry.path : null,
  )
}

/** The files a conversation on a server names, and one of them brought here until it is let go. */
export interface ServerFiles {
  named(texts: readonly string[]): Promise<readonly (string | null)[]>
  namedEntries?(texts: readonly string[]): Promise<Found>
  bringFolder?(path: string, into: string): Promise<FolderCopy>
  sizeOfFolder?(path: string): Promise<FolderSize>
  bring(path: string): Promise<BroughtFile>
}

export function filesOnServer(
  { sshHost, id }: Pick<ProviderConnection, 'sshHost' | 'id'>,
  cwd: string,
  folderLocations?: FolderLocations,
): ServerFiles {
  const host = sshHost!
  return {
    namedEntries: (texts) => namedEntries(host, cwd, texts),
    bringFolder: (path, into) =>
      serverFiles({ host, connection: id, cwd }, { folderLocations }).bringFolder(path, into),
    sizeOfFolder: (path) => serverFiles({ host, connection: id, cwd }).sizeOfFolder(path),
    named: (texts) => namedFiles(host, cwd, texts),
    bring: (path) => serverFiles({ host, connection: id, cwd }).bring(path),
  }
}
