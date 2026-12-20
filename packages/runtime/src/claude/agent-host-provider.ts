import { join } from 'node:path'
import type { AgentRuntime } from '../runtime'
import { claudeServerReadiness } from './server-readiness'

/** Claude finds its own sign-in; the host builds the same runtime as it does in the app. */
export function claudeAgentHostProvider(
  root: string,
  runtimeFor: (program: string) => AgentRuntime,
) {
  const runtime = () => runtimeFor('claude')
  return {
    readiness: () =>
      claudeServerReadiness({ env: process.env, installLock: join(root, 'claude-install') }),
    runtime,
    models: () => runtime().listModels({ providerHome: join(root, 'claude') }),
  }
}
