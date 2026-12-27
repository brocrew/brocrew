import { posix } from 'node:path'
import { NO_ANSWER_IN_TIME } from '@brobot2/shared/remote-server'
import { isStanding, type DocumentPlace, type Looked } from '../documents-here'
import { linkFailureOf, runSsh, type SshSeams } from './ssh'

/** What the server says before its answers, after whatever its login greeting said. */
const ANSWERS = 'brocrew-documents'

/** How long a server may take to say what its files are. */
const LOOK_LIMIT_MS = 15_000

/**
 * Says of the path `p`: `f`, its time, its size and its full path, a folder's with a slash at its
 * end; `n` where it may not be looked at; `g` where neither is. Both ways of `stat` are asked,
 * Linux's and the BSDs'.
 */
const SAY =
  'say() { case $p in "~/"*) p=$HOME/${p#??} ;; esac; e=; [ ! -d "$p" ] || e=/; if [ -n "$e" ] || [ -f "$p" ]; then ' +
  's=$(stat -L -c "%Y %s" -- "$p" 2>/dev/null || stat -L -f "%m %z" -- "$p"); ' +
  'printf "f %s %s/%s%s\\n" "$s" "$(cd -P -- "$(dirname -- "$p")" && pwd -P)" "$(basename -- "$p")" "$e"; ' +
  'else case $(LC_ALL=C ls -dL -- "$p" 2>&1) in *"ermission denied"*) echo n ;; *) echo g ;; esac; fi; }'

const NOT_ALLOWED = 'Permission denied'

function heard(line: string | undefined): Looked {
  const file = /^f (-?\d+) (\d+) (.+)$/.exec(line ?? '')
  if (file !== null)
    return {
      updatedAt: Number(file[1]) * 1000,
      bytes: Number(file[2]),
      path: posix.normalize(file[3]!),
    }
  if (line === 'g') return 'gone'
  if (line === 'n') return { why: NOT_ALLOWED }
  if (!line) throw new Error('The server did not answer.')
  // Such as a file that was replaced while it was looked at.
  return { why: 'It could not be looked at just now.' }
}

/** A line break would answer for the next path. */
const oneLine = (path: string): string => (/[\r\n\0]/.test(path) ? '' : path)

/** The documents on one server, looked at and read over ssh. Nothing of them is saved here. */
export function documentsThere(host: string, ssh: SshSeams = {}): DocumentPlace {
  /** What the script answers to these lines, from the first byte after its greeting. */
  async function ask(script: string, lines: readonly string[], signal?: AbortSignal) {
    const said = await runSsh(host, `sh -c '${SAY}; echo ${ANSWERS}; ${script}'`, ssh, {
      stdin: Buffer.from(lines.map((line) => `${line}\n`).join('')),
      signal,
    })
    const lost = linkFailureOf(said.code, said.stderr)
    if (lost !== null) throw lost
    const greeting = said.bytes.indexOf(`${ANSWERS}\n`)
    if (greeting < 0) throw new Error('The server did not answer.')
    return said.bytes.subarray(greeting + ANSWERS.length + 1)
  }
  return {
    async look(paths) {
      const limit = AbortSignal.timeout(LOOK_LIMIT_MS)
      const answers = await ask(
        'while IFS= read -r p; do say; done',
        paths.map(oneLine),
        limit,
      ).catch((error: unknown) => {
        throw limit.aborted ? new Error(NO_ANSWER_IN_TIME) : error
      })
      const lines = answers.toString('utf8').split('\n')
      return paths.map((_, at) => heard(lines[at]))
    },
    async read(path, most) {
      const answer = await ask(
        `IFS= read -r p; if [ -f "$p" ] && ! [ -r "$p" ]; then echo n; else say; [ ! -f "$p" ] || head -c ${String(most)} -- "$p"; fi`,
        [oneLine(path)],
      )
      const end = answer.indexOf('\n')
      const found = heard(answer.subarray(0, Math.max(end, 0)).toString('utf8'))
      if (!isStanding(found)) return found
      return found.path.endsWith('/') ? 'gone' : { ...found, head: answer.subarray(end + 1) }
    },
  }
}
