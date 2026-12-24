import { serverStepFailed, withDeadline, type ModelChoice } from '@brobot2/runtime'
import {
  agentHostVersion,
  AGENT_HOST_INSTALL_LIMIT_MS,
  NO_ANSWER_IN_TIME,
  shellQuoted,
  type ServerState,
  type AgentHostStatus,
} from '@brobot2/shared/remote-server'
import { askAgentHost, NoAnswer } from './ask'
import { installAgentHost, OlderOneRunsATurn, SetupFailed } from './install'
import { SshFailed, type SshSeams } from './ssh'

/** The agent host as this build of the app carries it. */
interface AgentHost {
  readonly bytes: Uint8Array
  readonly version: string
}

export const agentHostFrom = (bytes: Uint8Array): AgentHost => ({
  bytes,
  version: agentHostVersion(bytes),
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

interface AgentHostCheckOptions {
  readonly ssh?: SshSeams
  readonly signal?: AbortSignal
  /** How long to wait, in seconds, for the freshly installed agent host to start. */
  readonly startWait?: number
  /**
   * Run before an older agent host is replaced, which forgets every answer it still keeps: takes
   * in the ones the app has not had yet, and says whether any conversation was asked about.
   */
  readonly beforeReplacing?: () => Promise<boolean>
}

/** How long an older agent host is kept for the answers it still has. */
const ANSWERS_LIMIT_MS = 30_000

/** The check running for each server connection, and how many callers still wait for it. */
interface Shared {
  readonly answer: Promise<ServerState>
  readonly stop: AbortController
  waiting: number
}
const checking = new Map<string, Shared>()

/**
 * Installs or replaces the agent host when this build's is not the one running, then asks it. One
 * dropped link sends every conversation on the server to check at once, and two installs at once
 * would copy and restart over each other, so a check asked while one runs shares it. A caller who
 * cancels stops waiting alone; the check itself stops only when no caller waits for it any more.
 */
export function checkAgentHost(
  target: ServerTarget,
  program: AgentHost,
  options: AgentHostCheckOptions = {},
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
    const fresh = ended.then(() => checkAgentHost(target, program, options))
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
  program: AgentHost,
  options: AgentHostCheckOptions,
): Promise<ServerState> {
  const { host, connection, provider } = target
  const ssh = options.ssh ?? {}
  const ask = <T>(op: string, args?: unknown, wait?: number) =>
    askAgentHost<T>(host, connection, op, args, ssh, options.signal, wait)
  try {
    const status = () =>
      ask<AgentHostStatus>('status').catch((error) => {
        if (error instanceof NoAnswer) return null
        throw error
      })
    let running = await status()
    if (
      options.beforeReplacing &&
      running !== null &&
      running.version !== program.version &&
      running.running === 0
    ) {
      // An answer that never arrives, as from an agent host that is stuck, doesn't keep it in place.
      const asked = await withDeadline(
        options.beforeReplacing(),
        ANSWERS_LIMIT_MS,
        'the agent host',
      ).catch(() => true)
      // An answer taken in can let the next message go to it.
      if (asked) running = await status()
    }
    // An older one that runs a turn stays for it, and answers the app meanwhile.
    if (running?.version !== program.version && !(running !== null && running.running > 0))
      await installAgentHost(host, connection, program.bytes, ssh, options).catch((error) => {
        if (!(error instanceof OlderOneRunsATurn)) throw error
      })
    // A first readiness installs the provider on the server, which may take as long as it allows.
    const answer = await ask<ServerState>('readiness', { provider }, AGENT_HOST_INSTALL_LIMIT_MS)
    // A sign-in or an admin step is done by the person, in a terminal on the Mac: the server's
    // command goes over ssh, with a terminal for sudo to ask its question.
    return (answer.state === 'not-signed-in' || answer.state === 'needs-admin') &&
      answer.command !== undefined
      ? { ...answer, command: `ssh -t ${pasteQuoted(host)} ${pasteQuoted(answer.command)}` }
      : answer
  } catch (error) {
    if (options.signal?.aborted) throw error
    if (error instanceof SetupFailed) return error.state
    const reason = (error as Error).message
    if (error instanceof SshFailed)
      return {
        state: 'cannot-connect',
        reason,
        command: `ssh ${pasteQuoted(host)}`,
        linkFailed: true,
        ...localNetworkSwitch(reason),
      }
    if (reason === NO_ANSWER_IN_TIME) return { state: 'cannot-connect', reason }
    return error instanceof NoAnswer
      ? serverStepFailed(error.said, "BroCrew's program on the server didn't answer. Check again.")
      : serverStepFailed(reason, "Couldn't check the server. Try again.")
  }
}

/** From macOS 15, ssh to an address on the person's own network can fail this way while BroCrew
 * lacks its Local Network permission, though Terminal, which is exempt, connects. Other causes
 * give the same words, so the hint says when it applies. */
function localNetworkSwitch(reason: string): Pick<ServerState, 'hint'> {
  return process.platform === 'darwin' && reason.includes('No route to host')
    ? {
        hint: 'If Terminal connects, allow BroCrew in Privacy & Security → Local Network (macOS 15+).',
      }
    : {}
}

/** The model list the server's provider reads, without installing anything. */
export async function agentHostModels(
  target: ServerTarget,
  options: AgentHostCheckOptions = {},
): Promise<ModelChoice[]> {
  return askAgentHost<ModelChoice[]>(
    target.host,
    target.connection,
    'models',
    { provider: target.provider },
    options.ssh ?? {},
    options.signal,
  )
}
