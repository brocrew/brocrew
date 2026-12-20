import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import {
  lastLineOf,
  shellQuoted,
  AGENT_HOST_STEP_LIMIT_MS,
  type ServerState,
} from '@brobot2/shared/remote-server'

export interface ClaudeServerSeams {
  readonly env: NodeJS.ProcessEnv
  readonly timeoutMs?: number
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
function claudeOnPath(env: NodeJS.ProcessEnv): string {
  for (const folder of (env['PATH'] ?? '').split(delimiter).filter(Boolean)) {
    const program = join(folder, 'claude')
    try {
      accessSync(program, constants.X_OK)
      return program
    } catch {
      // Not in this folder.
    }
  }
  return 'claude'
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

/** The account supplies Claude and its sign-in; readiness runs its PATH program and asks it. */
export async function claudeServerReadiness(
  { env, timeoutMs = AGENT_HOST_STEP_LIMIT_MS }: ClaudeServerSeams = { env: process.env },
): Promise<ServerState> {
  const version = await runClaude(['--version'], env, timeoutMs)
  if (version.error !== null) {
    const said = version.stderr.trim() || version.stdout.trim()
    return {
      state: 'cannot-connect',
      reason:
        version.error.code === 'ENOENT'
          ? "Claude isn't available on the server. Install Claude Code on the server, then Check again."
          : said
            ? `Claude could not run on the server: ${lastLineOf(said)}`
            : 'Claude could not run on the server.',
    }
  }
  // Claude answers this from its own files, signed in or not.
  const status = await runClaude(['auth', 'status'], env, timeoutMs)
  const loggedIn = signedIn(status.stdout.trim())
  if (loggedIn === true) return { state: 'ready', reason: 'Claude is signed in.' }
  if (loggedIn === null) return { state: 'ready', reason: 'Claude is installed.' }
  // Run in a terminal on the Mac, over `ssh -t`: the same program opens its own sign-in.
  return {
    state: 'not-signed-in',
    reason: 'Not signed in on the server.',
    command: `${shellQuoted(claudeOnPath(env))} auth login`,
  }
}
