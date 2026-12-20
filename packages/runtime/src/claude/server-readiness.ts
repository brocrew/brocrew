import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import { withProviderHomeLock } from '../internal/provider-home'
import {
  lastLineOf,
  shellQuoted,
  AGENT_HOST_STEP_LIMIT_MS,
  type ServerState,
} from '@brobot2/shared/remote-server'

/** Anthropic's own public installer, run as a person runs it. It puts `claude` in ~/.local/bin. */
export const CLAUDE_SERVER_INSTALL = 'curl -fsSL https://claude.ai/install.sh | bash'

export interface ClaudeServerSeams {
  readonly env: NodeJS.ProcessEnv
  readonly timeoutMs?: number
  /** Installs Claude on a server that has none. */
  readonly install?: () => Promise<{ code: number; output: string }>
  /** Where one install at a time is held, whichever check asks. */
  readonly installLock?: string
}

function installClaude(
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) =>
    execFile(
      'bash',
      ['-o', 'pipefail', '-c', CLAUDE_SERVER_INSTALL],
      { env, timeout: timeoutMs, killSignal: 'SIGKILL' },
      (error, stdout, stderr) =>
        resolve({
          code: error === null ? 0 : typeof error.code === 'number' ? error.code : 1,
          output: `${stdout}${stderr}${error !== null && stdout + stderr === '' ? error.message : ''}`,
        }),
    ),
  )
}

interface Ran {
  readonly error: (Error & { code?: unknown }) | null
  readonly stdout: string
  readonly stderr: string
}

function runClaude(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<Ran> {
  return new Promise((resolve) =>
    execFile(
      'claude',
      [...args],
      { env, timeout: timeoutMs, killSignal: 'SIGKILL' },
      (error, stdout, stderr) => resolve({ error, stdout, stderr }),
    ),
  )
}

/** The `claude` the account's PATH runs, so the sign-in command names that same program. */
function claudeOnPath(env: NodeJS.ProcessEnv): string | null {
  for (const folder of (env['PATH'] ?? '').split(delimiter).filter(Boolean)) {
    const program = join(folder, 'claude')
    try {
      accessSync(program, constants.X_OK)
      return program
    } catch {
      // Not in this folder.
    }
  }
  return null
}

/** What `claude auth status` says about the sign-in; null when it does not say. */
function signedIn(said: string): boolean | null {
  try {
    const status = JSON.parse(said) as { loggedIn?: unknown }
    return typeof status.loggedIn === 'boolean' ? status.loggedIn : null
  } catch {
    return null
  }
}

/**
 * Puts Claude on a server whose account has none on its PATH, one install at a time. A `claude`
 * already there is never installed over, even one that does not run.
 */
async function installedIfAbsent(
  seams: ClaudeServerSeams,
  timeoutMs: number,
): Promise<ServerState | null> {
  if (claudeOnPath(seams.env) !== null) return null
  const lock = seams.installLock ?? join(seams.env['HOME'] ?? '.', '.brocrew', 'claude')
  return await withProviderHomeLock(
    lock,
    async () => {
      if (claudeOnPath(seams.env) !== null) return null
      const install = await (seams.install ?? (() => installClaude(seams.env, timeoutMs)))()
      if (install.code !== 0) {
        return {
          state: 'cannot-connect',
          reason: `Claude did not install: ${lastLineOf(install.output)}`,
        }
      }
      return claudeOnPath(seams.env) === null
        ? { state: 'cannot-connect', reason: 'Claude did not install: its program does not run.' }
        : null
    },
    { timeoutMs },
  )
}

/** Readiness installs Claude where the account has none, runs the account's program, and asks it. */
export async function claudeServerReadiness(
  seams: ClaudeServerSeams = { env: process.env },
): Promise<ServerState> {
  const { env, timeoutMs = AGENT_HOST_STEP_LIMIT_MS } = seams
  const failed = await installedIfAbsent(seams, timeoutMs)
  if (failed !== null) return failed
  const version = await runClaude(['--version'], env, timeoutMs)
  if (version.error !== null) {
    const said = version.stderr.trim() || version.stdout.trim()
    return {
      state: 'cannot-connect',
      reason: said
        ? `Claude could not run on the server: ${lastLineOf(said)}`
        : 'Claude could not run on the server.',
    }
  }
  const reported = /\d+\.\d+\.\d+\S*/.exec(version.stdout)?.[0]
  const withVersion = reported === undefined ? {} : { version: reported }
  // Claude answers this from its own files, signed in or not.
  const status = await runClaude(['auth', 'status'], env, timeoutMs)
  const loggedIn = signedIn(status.stdout.trim())
  if (loggedIn === true) return { state: 'ready', reason: 'Claude is signed in.', ...withVersion }
  if (loggedIn === null) return { state: 'ready', reason: 'Claude is installed.', ...withVersion }
  // Run in a terminal on the Mac, over `ssh -t`: the same program opens its own sign-in.
  return {
    ...withVersion,
    state: 'not-signed-in',
    reason: 'Not signed in on the server.',
    command: `${shellQuoted(claudeOnPath(env) ?? 'claude')} auth login`,
  }
}
