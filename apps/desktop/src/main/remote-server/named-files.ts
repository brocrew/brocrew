import { posix } from 'node:path'
import type { ProviderConnection } from '@brobot2/shared'
import { isStanding, type Standing } from '../documents-here'
import { heard, SAY } from './documents-there'
import { serverFiles, type BroughtFile } from './files'
import { asALine, askServer, FROM_HOME, type SshSeams } from './ssh'

/**
 * Says what each path is, and the path as it was asked, which a link in it does not change. Most
 * names in a message are no file, so the server starts no program to say that of one.
 */
const LOOK =
  `${SAY}; while IFS= read -r p; do ${FROM_HOME}; ` +
  'if [ -f "$p" ]; then say; else echo g; fi; printf "%s\\n" "$p"; done'

type Found = readonly (Pick<Standing, 'path' | 'bytes'> | null)[]

async function look(host: string, paths: readonly string[], ssh: SshSeams): Promise<Found> {
  const lines = (await askServer(host, LOOK, paths, ssh)).toString('utf8').split('\n')
  return paths.map((_, at) => {
    const found = heard(lines[2 * at])
    return isStanding(found) ? { path: lines[2 * at + 1]!, bytes: found.bytes } : null
  })
}

/** For each server: what is asked while a look is out, which the next one answers together. */
const next = new Map<string, { readonly paths: string[]; readonly answer: Promise<Found> }>()
const out = new Map<string, Promise<unknown>>()

/**
 * The files of a server that texts of a conversation there name: the full path and size of each,
 * or null where there is none. One look at a time, however many messages ask. Throws while the server
 * can't be reached.
 */
export async function namedFiles(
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

/** The files a conversation on a server names, and one of them brought here until it is let go. */
export interface ServerFiles {
  named(texts: readonly string[]): Promise<Found>
  bring(path: string): Promise<BroughtFile>
}

export function filesOnServer(
  { sshHost, id }: Pick<ProviderConnection, 'sshHost' | 'id'>,
  cwd: string,
): ServerFiles {
  const host = sshHost!
  return {
    named: (texts) => namedFiles(host, cwd, texts),
    bring: (path) => serverFiles({ host, connection: id, cwd }).bring(path),
  }
}
