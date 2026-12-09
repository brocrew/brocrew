/**
 * What the Mac and BroCrew's server program say to each other, and what a server reports.
 * One message format: a line of JSON per message. It names no provider.
 */
import { createHash } from 'node:crypto'

type ServerStateName = 'ready' | 'not-signed-in' | 'needs-admin' | 'cannot-connect'

/** What a server is: one state, one reason line, and the command to copy where there is one. */
export interface ServerState {
  readonly state: ServerStateName
  readonly reason: string
  readonly command?: string
  /** The check failed on the link itself (ssh), not on something the server answered. */
  readonly linkFailed?: true
}

interface ServerRequest {
  readonly id: number
  readonly op: string
  readonly args?: unknown
}

export type ServerReply =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | {
      readonly id: number
      readonly ok: false
      readonly error: string
      readonly details?: Record<string, unknown>
    }

/** The server program's answer to `status`: which build it is, and how many turns it is running. */
export interface ServerStatus {
  readonly version: string
  readonly running: number
}

export function encodeLine(message: ServerRequest | ServerReply): string {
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

function parsed(line: string): Record<string, unknown> {
  const value: unknown = JSON.parse(line)
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { id?: unknown }).id !== 'number'
  )
    throw new Error('not a server message')
  return value as Record<string, unknown>
}

export function parseRequest(line: string): ServerRequest {
  const message = parsed(line)
  if (typeof message['op'] !== 'string') throw new Error('not a server request')
  return message as unknown as ServerRequest
}

export function parseReply(line: string): ServerReply {
  const message = parsed(line)
  if (typeof message['ok'] !== 'boolean') throw new Error('not a server reply')
  return message as unknown as ServerReply
}

/** Names one build of the server program: the Mac and the server work it out from the same bytes. */
export function programVersion(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 16)
}

/** The last line of what a command said: the one that says why it failed. */
export function lastLineOf(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
  return lines.at(-1) ?? 'no reason given'
}

/** One word for a POSIX shell, taken literally whatever it holds; plain words stay as they are. */
export function shellQuoted(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`
}

/** Where BroCrew keeps its files on a server, under the account's home. A socket's path must stay short. */
export const SERVER_ROOT = '.brocrew'

/** Where one version of Node lives on the server; the program runs on it. */
export function nodeFolder(home: string, version: string): string {
  return `${home}/${SERVER_ROOT}/node/${version}`
}

/** The folder one connection's program and socket live in. */
export function serverFolder(home: string, connection: string): string {
  return `${home}/${SERVER_ROOT}/c/${connection}`
}

export function serviceName(connection: string): string {
  return `brocrew-server-${connection}`
}
