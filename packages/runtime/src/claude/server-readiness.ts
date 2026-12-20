import { execFile } from 'node:child_process'
import {
  lastLineOf,
  AGENT_HOST_STEP_LIMIT_MS,
  type ServerState,
} from '@brobot2/shared/remote-server'

export interface ClaudeServerSeams {
  readonly env: NodeJS.ProcessEnv
  readonly timeoutMs?: number
}

/** The account supplies Claude and its sign-in; readiness only runs its PATH program. */
export function claudeServerReadiness(
  { env, timeoutMs = AGENT_HOST_STEP_LIMIT_MS }: ClaudeServerSeams = { env: process.env },
): Promise<ServerState> {
  return new Promise((resolve) => {
    execFile(
      'claude',
      ['--version'],
      { env, timeout: timeoutMs, killSignal: 'SIGKILL' },
      (error, stdout, stderr) => {
        const said = stderr.trim() || stdout.trim()
        resolve(
          error === null
            ? { state: 'ready', reason: 'Claude is installed.' }
            : {
                state: 'cannot-connect',
                reason:
                  error.code === 'ENOENT'
                    ? "Claude isn't available on the server. Install Claude Code on the server, then Check again."
                    : said
                      ? `Claude could not run on the server: ${lastLineOf(said)}`
                      : 'Claude could not run on the server.',
              },
        )
      },
    )
  })
}
