import { posix } from 'node:path'
import { NO_ANSWER_IN_TIME } from '@brobot2/shared/remote-server'
import {
  isStanding,
  START_OF_A_LARGER_FILE,
  type DocumentPlace,
  type Looked,
} from '../documents-here'
import { asALine, askServer, askServerForMore, FROM_HOME, type SshSeams } from './ssh'

/** How long a server may take to say what its files are. */
const LOOK_LIMIT_MS = 15_000

/**
 * Says of the path `p`: `f`, its time, its size and its full path, a folder's with a slash at its
 * end; `n` where it may not be looked at; `g` where neither is. Both ways of `stat` are asked,
 * Linux's and the BSDs'.
 */
const SAY =
  `say() { ${FROM_HOME}; ` +
  'e=; [ ! -d "$p" ] || e=/; if [ -n "$e" ] || [ -f "$p" ]; then ' +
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

/** The documents on one server, looked at and read over ssh. Nothing of them is saved here. */
export function documentsThere(host: string, ssh: SshSeams = {}): DocumentPlace {
  const ask = (script: string, paths: readonly string[], signal?: AbortSignal) =>
    askServer(host, `${SAY}; ${script}`, paths.map(asALine), ssh, signal)
  return {
    async look(paths) {
      const limit = AbortSignal.timeout(LOOK_LIMIT_MS)
      const answers = await ask('while IFS= read -r p; do say; done', paths, limit).catch(
        (error: unknown) => {
          throw limit.aborted ? new Error(NO_ANSWER_IN_TIME) : error
        },
      )
      const lines = answers.toString('utf8').split('\n')
      return paths.map((_, at) => heard(lines[at]))
    },
    async read(path, most) {
      const answer = await ask(
        `IFS= read -r p; if [ -f "$p" ] && ! [ -r "$p" ]; then echo n; else say; k=${String(most)}; [ "\${s##* }" -le $k ] 2>/dev/null || [ $k -le ${String(START_OF_A_LARGER_FILE)} ] || k=${String(START_OF_A_LARGER_FILE)}; [ ! -f "$p" ] || head -c $k -- "$p"; fi`,
        [path],
      )
      const end = answer.indexOf('\n')
      const found = heard(answer.subarray(0, Math.max(end, 0)).toString('utf8'))
      if (!isStanding(found)) return found
      return found.path.endsWith('/') ? 'gone' : { ...found, head: answer.subarray(end + 1) }
    },
    async send(path) {
      const { first, rest } = await askServerForMore(
        host,
        `${SAY}; IFS= read -r p; if [ -f "$p" ] && ! [ -r "$p" ]; then echo n; else say; [ ! -f "$p" ] || head -c "\${s##* }" -- "$p"; fi`,
        [asALine(path)],
        ssh,
      )
      const found = heard(first)
      if (isStanding(found) && !found.path.endsWith('/')) return { ...found, body: rest }
      rest.destroy()
      return isStanding(found) ? 'gone' : found
    },
  }
}
