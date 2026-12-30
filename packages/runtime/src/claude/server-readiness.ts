import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import { withProviderHomeLock } from '../internal/provider-home'
import {
  runServerStep,
  serverStepFailed,
  NOT_SIGNED_IN_HERE,
  SIGN_IN_REFUSED_HERE,
  WHILE_IT_MOVES,
} from '../internal/server-step'
import {
  shellQuoted,
  AGENT_HOST_INSTALL_LIMIT_MS,
  AGENT_HOST_STEP_LIMIT_MS,
  type ServerState,
} from '@brobot2/shared/remote-server'

/** Anthropic's own public installer, run as a person runs it. It puts `claude` in ~/.local/bin. */
export const CLAUDE_SERVER_INSTALL = 'curl -fsSL https://claude.ai/install.sh | bash'

/** The same, with curl's own patience for a slow line, also for what the installer downloads. */
const PATIENTLY = `curl() { command curl ${WHILE_IT_MOVES} "$@"; }; export -f curl; ${CLAUDE_SERVER_INSTALL}`

export interface ClaudeServerSeams {
  readonly env: NodeJS.ProcessEnv
  readonly timeoutMs?: number
  /** Installs Claude on a server that has none. */
  readonly install?: () => Promise<{ code: number; output: string }>
  /** Where one install at a time is held, whichever check asks. */
  readonly installLock?: string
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
export function claudeOnPath(env: NodeJS.ProcessEnv): string | null {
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

/** What `claude auth status` says: whether it is signed in, null when it does not say, and how. */
function signIn(said: string): { readonly held: boolean | null; readonly how?: unknown } {
  try {
    const status = JSON.parse(said) as { loggedIn?: unknown; authMethod?: unknown }
    return {
      held: typeof status.loggedIn === 'boolean' ? status.loggedIn : null,
      how: status.authMethod,
    }
  } catch {
    return { held: null }
  }
}

/**
 * Puts Claude on a server whose account has none on its PATH, one install at a time. A `claude`
 * already there is never installed over, even one that does not run.
 */
async function installedIfAbsent(seams: ClaudeServerSeams): Promise<ServerState | null> {
  if (claudeOnPath(seams.env) !== null) return null
  const lock = seams.installLock ?? join(seams.env['HOME'] ?? '.', '.brocrew', 'claude')
  return await withProviderHomeLock(
    lock,
    async () => {
      if (claudeOnPath(seams.env) !== null) return null
      const install = await (
        seams.install ??
        (() =>
          runServerStep(
            'bash',
            ['-o', 'pipefail', '-c', PATIENTLY],
            seams.env,
            AGENT_HOST_INSTALL_LIMIT_MS,
          ))
      )()
      return install.code !== 0 || claudeOnPath(seams.env) === null
        ? serverStepFailed(install.output, "Couldn't install Claude on the server.")
        : null
    },
    { timeoutMs: seams.timeoutMs ?? AGENT_HOST_INSTALL_LIMIT_MS },
  )
}

/** Readiness installs Claude where the account has none, runs the account's program, and asks it. */
export async function claudeServerReadiness(
  seams: ClaudeServerSeams = { env: process.env },
  refused: () => boolean = () => false,
): Promise<ServerState> {
  const { env, timeoutMs = AGENT_HOST_STEP_LIMIT_MS } = seams
  const failed = await installedIfAbsent(seams)
  if (failed !== null) return failed
  const version = await runClaude(['--version'], env, timeoutMs)
  if (version.error !== null)
    return serverStepFailed(
      version.stderr.trim() || version.stdout,
      "Claude doesn't run on this server.",
    )
  const said = /(\d+\.\d+\.\d+)/.exec(version.stdout)?.[1]
  const its = said === undefined ? {} : { version: said }
  // Claude answers this from its own files, signed in or not. It is asked to read no settings
  // file, as agents are started (`settingSources: []`): a sign-in they never read does not count.
  const status = await runClaude(['--setting-sources=', 'auth', 'status'], env, timeoutMs)
  const { held, how } = signIn(status.stdout.trim())
  // The refusal is of the account signed in there. Signing in again would not replace a key.
  const refusedNow = held === true && how === 'claude.ai' && refused()
  if (held === true && !refusedNow)
    return { state: 'ready', reason: 'Claude is signed in.', ...its }
  if (held === null) return { state: 'ready', reason: 'Claude is installed.', ...its }
  // Run in a terminal on the Mac, over `ssh -t`: the same program opens its own sign-in.
  return {
    state: 'not-signed-in',
    reason: refusedNow ? SIGN_IN_REFUSED_HERE : NOT_SIGNED_IN_HERE,
    command: `${shellQuoted(claudeOnPath(env) ?? 'claude')} auth login`,
    ...its,
  }
}
