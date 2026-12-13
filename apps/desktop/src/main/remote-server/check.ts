import { randomUUID } from 'node:crypto'
import type { ModelChoice } from '@brobot2/runtime'
import {
  programVersion,
  SERVER_STEP_LIMIT_MS,
  shellQuoted,
  type ServerState,
  type ServerStatus,
} from '@brobot2/shared/remote-server'
import { askServer, NoAnswer, SshFailed } from './ask'
import { installServer } from './install'
import type { SshSeams } from './ssh'

/** The server program as this build of the app carries it. */
interface ServerProgram {
  readonly bytes: Uint8Array
  readonly version: string
}

export const serverProgramFrom = (bytes: Uint8Array): ServerProgram => ({
  bytes,
  version: programVersion(bytes),
})

/** One word of a line the person pastes on this computer. Windows' cmd.exe knows no single quotes. */
function pasteQuoted(text: string): string {
  const quoted = shellQuoted(text)
  return process.platform === 'win32' && quoted !== text ? `"${text}"` : quoted
}

/** Which server, which connection of ours it is for, and which provider is asking about it. */
interface ServerTarget {
  readonly host: string
  readonly connection: string
  readonly provider: string
}

interface ServerOptions {
  readonly ssh?: SshSeams
  readonly signal?: AbortSignal
  /** How long to wait, in seconds, for a program that was just installed to start. */
  readonly startWait?: number
}

/** The check running for each server connection, and how many callers still wait for it. */
interface Shared {
  readonly answer: Promise<ServerState>
  readonly stop: AbortController
  waiting: number
}
const checking = new Map<string, Shared>()

/**
 * Installs or replaces the program when this build's is not the one running, then asks it. One
 * dropped link sends every conversation on the server to check at once, and two installs at once
 * would copy and restart over each other, so a check asked while one runs shares it. A caller who
 * cancels stops waiting alone; the check itself stops only when no caller waits for it any more.
 */
export function checkServer(
  target: ServerTarget,
  program: ServerProgram,
  options: ServerOptions = {},
): Promise<ServerState> {
  const signal = options.signal
  if (signal?.aborted) return Promise.reject(signal.reason)
  const key = JSON.stringify([target.host, target.connection, target.provider])
  let shared = checking.get(key)
  if (shared?.stop.signal.aborted) {
    // Every caller left it and it is ending: let it end, then check afresh.
    const ended = shared.answer.then(
      () => {},
      () => {},
    )
    const fresh = ended.then(() => checkServer(target, program, options))
    return signal ? whileWaiting(fresh, signal) : fresh
  }
  if (!shared) {
    const stop = new AbortController()
    const answer = checkOnce(target, program, { ...options, signal: stop.signal }).finally(() =>
      checking.delete(key),
    )
    // Every caller may have stopped waiting; the answer then has no one to reach.
    answer.catch(() => {})
    shared = { answer, stop, waiting: 0 }
    checking.set(key, shared)
  }
  const one = shared
  one.waiting += 1
  if (!signal) return one.answer
  return whileWaiting(one.answer, signal, () => {
    one.waiting -= 1
    if (one.waiting === 0) one.stop.abort(signal.reason)
  })
}

/** Waits for `answer` until `signal` cancels this caller's wait, then calls `left`. */
function whileWaiting<T>(answer: Promise<T>, signal: AbortSignal, left = () => {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      reject(signal.reason)
      left()
    }
    signal.addEventListener('abort', cancel, { once: true })
    answer.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

async function checkOnce(
  target: ServerTarget,
  program: ServerProgram,
  options: ServerOptions,
): Promise<ServerState> {
  const { host, connection, provider } = target
  const ssh = options.ssh ?? {}
  const ask = <T>(op: string, args?: unknown, wait?: number) =>
    askServer<T>(host, connection, op, args, ssh, options.signal, wait)
  try {
    const running = await ask<ServerStatus>('status').catch((error) => {
      if (error instanceof NoAnswer) return null
      throw error
    })
    if (running?.version !== program.version) {
      if (running !== null && running.running > 0) {
        return {
          state: 'cannot-connect',
          reason: 'An older version of the server program is still running a turn.',
        }
      }
      await installServer(host, connection, program.bytes, ssh, options)
    }
    // A first readiness installs the provider on the server, which may take as long as it allows.
    const answer = await ask<ServerState>('readiness', { provider }, SERVER_STEP_LIMIT_MS)
    // A sign-in or an admin step is done by the person, in a terminal on the Mac: the server's
    // command goes over ssh, with a terminal for sudo to ask its question.
    return (answer.state === 'not-signed-in' || answer.state === 'needs-admin') &&
      answer.command !== undefined
      ? { ...answer, command: `ssh -t ${pasteQuoted(host)} ${pasteQuoted(answer.command)}` }
      : answer
  } catch (error) {
    if (options.signal?.aborted) throw error
    const reason = (error as Error).message
    return error instanceof SshFailed
      ? {
          state: 'cannot-connect',
          reason: withLocalNetworkSwitch(reason),
          command: `ssh ${pasteQuoted(host)}`,
          linkFailed: true,
        }
      : { state: 'cannot-connect', reason }
  }
}

/** From macOS 15, ssh to an address on the person's own network can fail this way while BroCrew
 * lacks its Local Network permission, though Terminal, which is exempt, connects. Other causes
 * give the same words, so the line says when it applies. */
function withLocalNetworkSwitch(reason: string): string {
  return process.platform === 'darwin' && reason.includes('No route to host')
    ? `${reason}. If Terminal connects, allow BroCrew in Privacy & Security → Local Network (macOS 15+).`
    : reason
}

/** The model list the server's provider reads, without installing anything. */
export async function serverModels(
  target: ServerTarget,
  options: ServerOptions = {},
): Promise<ModelChoice[]> {
  return askServer<ModelChoice[]>(
    target.host,
    target.connection,
    'turn.models',
    { key: randomUUID(), provider: target.provider },
    options.ssh ?? {},
    options.signal,
  )
}
