import {
  AGENT_HOST_ANSWER_LIMIT_MS,
  encodeLine,
  LineReader,
  lastLineOf,
  NO_ANSWER_IN_TIME,
  nodeFolder,
  agentHostFolder,
  type AgentHostReply,
} from '@brobot2/shared/remote-server'
import { NODE_VERSION } from './install'
import { SSH_FAILED, spawnSsh, type SshSeams } from './ssh'

/** ssh could not reach the server; the message is ssh's own. */
export class SshFailed extends Error {}
/** The agent host answered nothing: it is not installed, not running, or died. */
export class NoAnswer extends Error {
  /** `said`: the last thing the server said instead. */
  constructor(readonly said: string) {
    super(`The agent host did not answer: ${said}`)
  }
}

/**
 * Runs this connection's agent host program over ssh's standard input and output: `bridge` joins the
 * running one, `rules` answers for the kept rules by itself.
 */
const agentHostCommand = (connection: string, what: 'bridge' | 'rules'): string =>
  `"${nodeFolder('$HOME', NODE_VERSION)}/bin/node" "${agentHostFolder('$HOME', connection)}/server.mjs" ${what}`

export const bridgeCommand = (connection: string): string => agentHostCommand(connection, 'bridge')

/** Asks the agent host one question, over ssh, and ends the session after its answer. */
export function askAgentHost<T>(
  host: string,
  connection: string,
  op: string,
  args: unknown,
  seams: SshSeams,
  signal?: AbortSignal,
  /** How long to wait for the answer. */
  wait = AGENT_HOST_ANSWER_LIMIT_MS,
  what: 'bridge' | 'rules' = 'bridge',
): Promise<T> {
  const deadline = AbortSignal.timeout(wait)
  const pending = signal === undefined ? deadline : AbortSignal.any([signal, deadline])
  return new Promise((resolve, reject) => {
    const child = spawnSsh(host, agentHostCommand(connection, what), seams, pending)
    const reader = new LineReader()
    let stderr = ''
    let answered = false
    child.stderr!.on('data', (chunk) => (stderr += chunk))
    child.stdout!.setEncoding('utf8')
    child.stdout!.on('data', (chunk: string) => {
      for (const line of reader.push(chunk)) {
        let reply: AgentHostReply
        try {
          reply = JSON.parse(line) as AgentHostReply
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
      const tooLate = deadline.aborted && pending.reason === deadline.reason
      reject(tooLate ? new Error(NO_ANSWER_IN_TIME) : error)
    })
    child.once('close', (code) => {
      if (answered) return
      // A connection killed under ssh (a dropped link) ends it by a signal, with no exit code: that
      // says nothing about the program, so it is not read as a program that did not answer.
      reject(
        code === SSH_FAILED || code === null
          ? new SshFailed(lastLineOf(stderr) || 'The connection to the server was lost.')
          : new NoAnswer(lastLineOf(stderr)),
      )
    })
    child.stdin!.on('error', () => {})
    child.stdin!.write(encodeLine({ id: 1, op, args }))
  })
}
