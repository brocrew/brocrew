import { spawn, type ChildProcess } from 'node:child_process'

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
export const SSH_FAILED = 255

export function spawnSsh(
  host: string,
  command: string,
  seams: SshSeams = {},
  signal?: AbortSignal,
): ChildProcess {
  return spawn(
    seams.program ?? 'ssh',
    [...OPTIONS, ...(seams.extraArgs ?? []), '--', host, command],
    { stdio: ['pipe', 'pipe', 'pipe'], signal },
  )
}

export interface SshResult {
  readonly code: number | null
  readonly stdout: string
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
    let stdout = ''
    let stderr = ''
    child.stdout!.on('data', (chunk) => (stdout += chunk))
    child.stderr!.on('data', (chunk) => (stderr += chunk))
    child.once('error', reject)
    child.once('close', (code) => resolve({ code, stdout, stderr }))
    child.stdin!.on('error', () => {})
    child.stdin!.end(options.stdin)
  })
}
