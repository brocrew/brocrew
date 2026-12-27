import { spawn, type ChildProcess } from 'node:child_process'
import { PassThrough, type Readable } from 'node:stream'
import { lastLineOf } from '@brobot2/shared/remote-server'

/** Which `ssh` to run; a test names its own. */
export interface SshSeams {
  readonly program?: string
  /** Which `sftp` to run, for copying files. */
  readonly sftpProgram?: string
  readonly extraArgs?: readonly string[]
}

// ssh answers from the person's own config and keys. It never asks anything: that is done once in
// Terminal, and what it says when it cannot connect is shown as it said it.
export const CONNECTION_OPTIONS = [
  '-o',
  'BatchMode=yes',
  '-o',
  'ConnectTimeout=10',
  '-o',
  'ServerAliveInterval=15',
  '-o',
  'ServerAliveCountMax=3',
]
const OPTIONS = ['-T', ...CONNECTION_OPTIONS]

/** ssh's own exit status for a failure of its own, as opposed to the command's. */
const SSH_FAILED = 255

/** ssh could not reach the server; the message is ssh's own. */
export class SshFailed extends Error {}

/**
 * The link's own failure, from how ssh ended; null when the server ended it. A connection killed
 * under ssh (a dropped link) ends it by a signal, with no exit code.
 */
export const linkFailureOf = (code: number | null, stderr: string): SshFailed | null =>
  code === SSH_FAILED || code === null
    ? new SshFailed(stderr.trim() ? lastLineOf(stderr) : 'The connection to the server was lost.')
    : null

/** When each server last answered anything, and when ssh last could not reach it or lost it. */
const answeredAt = new Map<string, number>()
const failedAt = new Map<string, number>()

/** How long a failure still says something of a server that nobody has tried since. */
const FAILURE_HOLDS_MS = 5 * 60_000

/** Whether the app could not reach this server just now, as far as it knows without asking it. */
export function serverNotReached(host: string): boolean {
  return Date.now() - (failedAt.get(host) ?? -Infinity) < FAILURE_HOLDS_MS
}

/** Every contact with a server starts here, so what each one shows of it is kept here. */
export function spawnSsh(
  host: string,
  command: string,
  seams: SshSeams = {},
  signal?: AbortSignal,
): ChildProcess {
  const child = spawn(
    seams.program ?? 'ssh',
    [...OPTIONS, ...(seams.extraArgs ?? []), '--', host, command],
    { stdio: ['pipe', 'pipe', 'pipe'], signal },
  )
  let lastHeard = Date.now()
  child.stdout!.on('data', () => {
    lastHeard = Date.now()
    answeredAt.set(host, lastHeard)
    failedAt.delete(host)
  })
  child.once('exit', (code) => {
    // An old link can be given up after a newer one has already been answered.
    if (code === SSH_FAILED && (answeredAt.get(host) ?? 0) <= lastHeard)
      failedAt.set(host, Date.now())
  })
  return child
}

export interface SshResult {
  readonly code: number | null
  readonly stdout: string
  /** `stdout` as it came. */
  readonly bytes: Buffer
  readonly stderr: string
}

/** Runs one command on the server, with `stdin` for it to read. */
export function runSsh(
  host: string,
  command: string,
  seams: SshSeams,
  options: { stdin?: Uint8Array; signal?: AbortSignal } = {},
): Promise<SshResult> {
  return new Promise((resolve, reject) => {
    const child = spawnSsh(host, command, seams, options.signal)
    const out: Buffer[] = []
    let stderr = ''
    child.stdout!.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr!.on('data', (chunk) => (stderr += chunk))
    child.once('error', reject)
    child.once('close', (code) => {
      const bytes = Buffer.concat(out)
      resolve({ code, stdout: bytes.toString('utf8'), bytes, stderr })
    })
    child.stdin!.on('error', () => {})
    child.stdin!.end(options.stdin)
  })
}

/** What the server says before its answers, after whatever its login greeting said. */
const ANSWERS = 'brocrew-answers'

/** For a script: the path `p` in full where it begins with the home folder's `~/`. */
export const FROM_HOME = 'case $p in "~/"*) p=$HOME/${p#??} ;; esac'

/** A path as one line for a script to read; one with a line break would answer for the next. */
export const asALine = (path: string): string => (/[\r\n\0]/.test(path) ? '' : path)

const asking = (script: string): string => `sh -c 'echo ${ANSWERS}; ${script}'`
const asLines = (lines: readonly string[]): Buffer =>
  Buffer.from(lines.map((line) => `${line}\n`).join(''))

/**
 * What a script on the server answers to the lines it reads, from the first byte on. The script
 * stands in single quotes. Throws while the server can't be reached.
 */
export async function askServer(
  host: string,
  script: string,
  lines: readonly string[],
  seams: SshSeams,
  signal?: AbortSignal,
): Promise<Buffer> {
  const said = await runSsh(host, asking(script), seams, { stdin: asLines(lines), signal })
  const lost = linkFailureOf(said.code, said.stderr)
  if (lost !== null) throw lost
  const greeting = said.bytes.indexOf(`${ANSWERS}\n`)
  if (greeting < 0) throw new Error('The server did not answer.')
  return said.bytes.subarray(greeting + ANSWERS.length + 1)
}

/**
 * As {@link askServer}, for an answer too large to hold: its first line, and the rest as it comes.
 * The rest ends with an error when the link is lost before it is whole, and the script ends when
 * nobody wants the rest any more.
 */
export function askServerForMore(
  host: string,
  script: string,
  lines: readonly string[],
  seams: SshSeams,
): Promise<{ readonly first: string; readonly rest: Readable }> {
  return new Promise((resolve, reject) => {
    const child = spawnSsh(host, asking(script), seams)
    const rest = new PassThrough()
    let head = Buffer.alloc(0)
    let stderr = ''
    const begin = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk])
      const greeting = head.indexOf(`${ANSWERS}\n`)
      const from = greeting + ANSWERS.length + 1
      const end = greeting < 0 ? -1 : head.indexOf('\n', from)
      if (end < 0) return
      child.stdout!.off('data', begin)
      rest.write(head.subarray(end + 1))
      child.stdout!.pipe(rest, { end: false })
      resolve({ first: head.subarray(from, end).toString('utf8'), rest })
    }
    child.stdout!.on('data', begin)
    child.stderr!.on('data', (chunk) => (stderr += chunk))
    child.once('error', reject)
    child.once('close', (code) => {
      const lost = linkFailureOf(code, stderr)
      // Settled already when the first line has come.
      reject(lost ?? new Error('The server did not answer.'))
      if (code === 0) rest.end()
      else rest.destroy(lost ?? new Error('The server stopped before the end.'))
    })
    // Whoever reads the rest hears of an error; one before that is said by the rejection.
    rest.on('error', () => {})
    rest.once('close', () => child.kill())
    child.stdin!.on('error', () => {})
    child.stdin!.end(asLines(lines))
  })
}
