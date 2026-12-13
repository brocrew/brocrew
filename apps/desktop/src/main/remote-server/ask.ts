import {
  encodeLine,
  LineReader,
  lastLineOf,
  nodeFolder,
  serverFolder,
  type ServerReply,
} from '@brobot2/shared/remote-server'
import { NODE_VERSION } from './install'
import { SSH_FAILED, spawnSsh, type SshSeams } from './ssh'

/** ssh could not reach the server; the message is ssh's own. */
export class SshFailed extends Error {}
/** The server program answered nothing: it is not installed, not running, or died. */
export class NoAnswer extends Error {}

/** Asks the program on the server one question, over ssh, and ends the session after its answer. */
export function askServer<T>(
  host: string,
  connection: string,
  op: string,
  args: unknown,
  seams: SshSeams,
  signal?: AbortSignal,
  /** How long to wait for the answer. */
  wait = 30_000,
): Promise<T> {
  const bridge =
    `"${nodeFolder('$HOME', NODE_VERSION)}/bin/node" ` +
    `"${serverFolder('$HOME', connection)}/server.mjs" bridge`
  const deadline = AbortSignal.timeout(wait)
  const pending = signal === undefined ? deadline : AbortSignal.any([signal, deadline])
  return new Promise((resolve, reject) => {
    const child = spawnSsh(host, bridge, seams, pending)
    const reader = new LineReader()
    let stderr = ''
    let answered = false
    child.stderr!.on('data', (chunk) => (stderr += chunk))
    child.stdout!.setEncoding('utf8')
    child.stdout!.on('data', (chunk: string) => {
      for (const line of reader.push(chunk)) {
        let reply: ServerReply
        try {
          reply = JSON.parse(line) as ServerReply
          if (reply === null || typeof reply !== 'object') continue
        } catch {
          continue // something else the server said on the way, such as a login greeting
        }
        answered = true
        child.stdin!.end()
        if (reply.ok) resolve(reply.value as T)
        else reject(new Error(reply.error))
      }
    })
    child.once('error', (error) => {
      reject(deadline.aborted && pending.reason === deadline.reason ? deadline.reason : error)
    })
    child.once('close', (code) => {
      if (answered) return
      // A connection killed under ssh (a dropped link) ends it by a signal, with no exit code: that
      // says nothing about the program, so it is not read as a program that did not answer.
      reject(
        code === SSH_FAILED || code === null
          ? new SshFailed(lastLineOf(stderr) || 'The connection to the server was lost.')
          : new NoAnswer(`The server program did not answer: ${lastLineOf(stderr)}`),
      )
    })
    child.stdin!.on('error', () => {})
    child.stdin!.write(encodeLine({ id: 1, op, args }))
  })
}
