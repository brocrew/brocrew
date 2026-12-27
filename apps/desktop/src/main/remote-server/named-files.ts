import { posix } from 'node:path'
import type { ProviderConnection } from '@brobot2/shared'
import { serverFiles, type BroughtFile } from './files'
import { linkFailureOf, runSsh, type SshSeams } from './ssh'

/** What the server says before its answers, after whatever its login greeting said. */
const ANSWERS = 'brocrew-files'

/** Reads one path a line, and answers each with the file's full path, or with an empty line. */
const LOOK =
  `echo ${ANSWERS}; while IFS= read -r p; do case $p in "~/"*) p=$HOME/\${p#??} ;; esac; ` +
  'if [ -f "$p" ]; then printf "%s\\n" "$p"; else echo; fi; done'

type Found = readonly (string | null)[]

async function look(host: string, paths: readonly string[], ssh: SshSeams): Promise<Found> {
  const said = await runSsh(host, `sh -c '${LOOK}'`, ssh, {
    stdin: Buffer.from(paths.map((path) => `${path}\n`).join('')),
  })
  const lost = linkFailureOf(said.code, said.stderr)
  if (lost !== null) throw lost
  const lines = said.stdout.split('\n')
  const from = lines.lastIndexOf(ANSWERS) + 1
  if (from === 0) throw new Error('The server did not answer.')
  return paths.map((_, at) => lines[from + at] || null)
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
    const said = posix.normalize(text.trim())
    // A line break would answer for the next path.
    const path = /[\r\n\0]/.test(said) ? '' : said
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
