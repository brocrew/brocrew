import type { AgentRuntime } from './runtime'
import { ClaudeRuntime, type ClaudeStart } from './claude'
import { CodexRuntime, createSpawnTransportFactory, type CodexStart } from './codex'

/** Where each provider's program is on this machine, and what it may read there. */
export interface HostPrograms {
  readonly claude?: {
    readonly program: () => string
    readonly managedRoot?: string
    readonly readableFolders?: readonly string[]
  }
  readonly codex?: { readonly command: () => string }
}

/** What one launch of each provider runs on: a key or a sign-in, as its connection prepared it. */
export interface ProviderStarts {
  readonly claude: ClaudeStart
  readonly codex: CodexStart
}

/**
 * The agent host: the one place a provider's runtime is built, on this Mac and on a server. The
 * app and the server program both ask it; each passes the programs of the machine it runs on.
 */
export function agentHost(programs: HostPrograms) {
  return {
    runtimeFor<P extends keyof ProviderStarts>(
      provider: P,
      start: ProviderStarts[P],
    ): AgentRuntime {
      if (provider === 'claude') {
        const claude = programs.claude!
        const given = start as ClaudeStart
        return new ClaudeRuntime(
          undefined,
          undefined,
          given.launchTokenProvider,
          given.authTokenProviderAsync,
          undefined,
          given.apiKeyProvider,
          undefined,
          given.whyNoLogin,
          claude.program(),
          claude.managedRoot,
          claude.readableFolders,
        )
      }
      const given = start as CodexStart
      return new CodexRuntime(
        createSpawnTransportFactory(programs.codex!.command()),
        given.authHealth,
        given.apiKey,
        given.signIn,
      )
    },
  }
}
