import { posix } from 'node:path'
import type { ProviderConnection } from '@brobot2/shared'
import { serverFiles, type BroughtFile } from './files'
import { asALine, askServer, FROM_HOME, linkFailureOf, runSsh, type SshSeams } from './ssh'

/** Reads one path a line, and answers each with the file's full path, or with an empty line. */
const LOOK =
  `while IFS= read -r p; do ${FROM_HOME}; ` +
  'if [ -f "$p" ]; then printf "%s\\n" "$p"; else echo; fi; done'

type Found = readonly (string | null)[]

async function look(host: string, paths: readonly string[], ssh: SshSeams): Promise<Found> {
  const lines = (await askServer(host, LOOK, paths, ssh)).toString('utf8').split('\n')
  return paths.map((_, at) => lines[at] || null)
}

/** How large one of its files is, asked of the server without bringing it. */
export async function bytesOf(host: string, path: string, ssh: SshSeams = {}): Promise<number> {
  const said = await runSsh(host, `sh -c 'IFS= read -r p; wc -c < "$p"'`, ssh, {
    stdin: Buffer.from(`${path}\n`),
  })
  const lost = linkFailureOf(said.code, said.stderr)
  if (lost !== null) throw lost
  if (said.code !== 0) throw new Error(said.stderr.trim())
  return Number(said.stdout.trim().split('\n').at(-1))
}

/** For each server: what is asked while a look is out, which the next one answers together. */
const next = new Map<string, { readonly paths: string[]; readonly answer: Promise<Found> }>()
const out = new Map<string, Promise<unknown>>()

/**
 * The files of a server that texts of a conversation there name: the full path of each, or null
 * where there is none. One look at a time, however many messages ask. Throws while the server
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
  bytes(path: string): Promise<number>
  bring(path: string): Promise<BroughtFile>
}

export function filesOnServer(
  { sshHost, id }: Pick<ProviderConnection, 'sshHost' | 'id'>,
  cwd: string,
): ServerFiles {
  const host = sshHost!
  return {
    named: (texts) => namedFiles(host, cwd, texts),
    bytes: (path) => bytesOf(host, path),
    bring: (path) => serverFiles({ host, connection: id, cwd }).bring(path),
  }
}
