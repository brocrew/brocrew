import { execFile } from 'node:child_process'
import type { ServerState } from '@brobot2/shared/remote-server'

export interface ClaudeServerSeams {
  readonly env: NodeJS.ProcessEnv
}

/** The account supplies Claude and its sign-in; readiness only runs its PATH program. */
export function claudeServerReadiness(
  { env }: ClaudeServerSeams = { env: process.env },
): Promise<ServerState> {
  return new Promise((resolve) => {
    execFile('claude', ['--version'], { env }, (error) => {
      resolve(
        error === null
          ? { state: 'ready', reason: 'Claude is installed.' }
          : {
              state: 'cannot-connect',
              reason:
                error.code === 'ENOENT'
                  ? "Claude isn't installed on the server."
                  : 'Claude could not run on the server.',
            },
      )
    })
  })
}
