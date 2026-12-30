import { join } from 'node:path'
import type { AgentRuntime } from '../runtime'
import { programNotOnTheServer, savedFile } from '../internal/server-step'
import { claudeCredentialsFilePath } from './auth'
import { claudeOnPath, claudeServerReadiness } from './server-readiness'

/** Claude finds its own sign-in; the host builds the same runtime as it does in the app. */
export function claudeAgentHostProvider(
  root: string,
  runtimeFor: (program: string) => AgentRuntime,
) {
  return {
    readiness: (refused: () => boolean) =>
      claudeServerReadiness(
        { env: process.env, installLock: join(root, 'claude-install') },
        refused,
      ),
    savedSignIn: () => savedFile(claudeCredentialsFilePath()),
    runtime: () => {
      if (claudeOnPath(process.env) === null) throw programNotOnTheServer('claude', 'Claude Code')
      return runtimeFor('claude')
    },
    models: () => runtimeFor('claude').listModels({ providerHome: join(root, 'claude') }),
  }
}
