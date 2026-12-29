/**
 * What the app and the agent host say to each other, and what a server reports.
 * One message format: a line of JSON per message. It names no provider.
 */
import { createHash } from 'node:crypto'
import type { Provider } from './providers'

type ServerStateName = 'ready' | 'not-signed-in' | 'needs-admin' | 'cannot-connect'

/** What a server is: one state, one reason line, and the command to copy where there is one. */
export interface ServerState {
  readonly state: ServerStateName
  readonly reason: string
  /** What the server printed about it: for Details, not for the page. */
  readonly printed?: string
  readonly command?: string
  /** The version the server's provider program says it is, when it says one. */
  readonly version?: string
  /** The check failed on the link itself (ssh), not on something the server answered. */
  readonly linkFailed?: true
  /** What to try next where the app knows it, in words a person reads. */
  readonly hint?: string
}

export interface AgentHostRequest {
  readonly id: number
  readonly op: string
  readonly args?: unknown
}

export type AgentHostReply =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | {
      readonly id: number
      readonly ok: false
      readonly error: string
      readonly details?: Record<string, unknown>
    }

/**
 * The agent host's answer to `status`: which build it is, and how many turns it is running.
 *
 * One that runs a turn stays across an update of the app, so an older build may be on the other end
 * of every request, for conversations it already has and for new ones. A change it could not serve,
 * to a request, its arguments or an answer, needs a number here that the app compares before it
 * uses an older build. One that reports no number is from before the first such change.
 */
export interface AgentHostStatus {
  readonly version: string
  readonly running: number
}

/** What the kept rules on a server are asked by; `folders` are in full, as the server said them. */
export interface ServerRulesRequest {
  readonly provider: Provider
  readonly folders: readonly string[]
}

export function encodeLine(message: AgentHostRequest | AgentHostReply): string {
  return JSON.stringify(message) + '\n'
}

/** Cuts a stream into its lines; a partial line waits for the rest. */
export class LineReader {
  private rest = ''
  push(chunk: string): string[] {
    const lines = (this.rest + chunk).split('\n')
    this.rest = lines.pop() ?? ''
    return lines.filter((line) => line !== '')
  }
}

/** Names one build of the agent host: the Mac and the server work it out from the same bytes. */
export function agentHostVersion(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 16)
}

/**
 * The last line of what a command said: the one that says why it failed. A Node program that
 * crashed says why above its stack, the error's fields and Node's version, so those are passed over.
 */
export function lastLineOf(text: string): string {
  const lines = text.split('\n').filter((line) => line.trim() !== '')
  if (lines.length > 1 && /^Node\.js v\d/.test(lines.at(-1)!.trim())) {
    lines.pop()
    while (lines.length > 1 && /^(\s|\}$)/.test(lines.at(-1)!)) lines.pop()
  }
  return lines.at(-1)?.trim() ?? 'no reason given'
}

/** One word for a POSIX shell, taken literally whatever it holds; plain words stay as they are. */
export function shellQuoted(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`
}

/** Where BroCrew keeps its files on a server, under the account's home. A socket's path must stay short. */
export const AGENT_HOST_ROOT = '.brocrew'

/** How long the agent host lets one step run, such as a provider's sign-in check. */
export const AGENT_HOST_STEP_LIMIT_MS = 900_000

/**
 * How long an install on a server may take. A download that stands still ends by itself long before,
 * so this is for a slow line: a provider's program is a few hundred megabytes.
 */
export const AGENT_HOST_INSTALL_LIMIT_MS = 2 * 60 * 60_000

/** How long the app waits for the agent host to answer a question, and what it says after that. */
export const AGENT_HOST_ANSWER_LIMIT_MS = 30_000
export const NO_ANSWER_IN_TIME = "The server didn't answer in time."

/** Where one version of Node lives on the server; the program runs on it. */
export function nodeFolder(home: string, version: string): string {
  return `${home}/${AGENT_HOST_ROOT}/node/${version}`
}

/** Where one connection's agent host and its socket live. */
export function agentHostFolder(home: string, connection: string): string {
  return `${home}/${AGENT_HOST_ROOT}/c/${connection}`
}

/**
 * Beside `files` in that folder: the kept documents agents looked up, which Claude reads there
 * without asking. What came with a message and what a plugin saved is in `files`.
 */
export const LOOKED_UP_DOCUMENTS = 'documents'

export function serviceName(connection: string): string {
  return `brocrew-server-${connection}`
}
