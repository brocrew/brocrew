import { PassThrough } from 'node:stream'
import type { Provider } from '@brobot2/shared'
import { RemoteLink } from '@brobot2/shared/remote-link'
import type { AgentRuntime } from './runtime'
import type { FailureTypes } from './remote/errors'
import {
  ClaudeRuntime,
  claudeKeychainTokenProviderAsync,
  ClaudeUnavailableError,
  whyNoClaudeLogin,
  type ClaudeStart,
} from './claude'
import {
  codexAuthHealth,
  codexSignInAsRead,
  CodexRuntime,
  CodexUnavailableError,
  createSpawnTransportFactory,
  NoCodexSignInOnThisComputerError,
  type CodexStart,
} from './codex'
import { createRemoteRuntime } from './remote/runtime'
import { turnOperations } from './remote/server'

/**
 * The failures of a launch on this machine that the app tells apart by type: a missing program,
 * and no sign-in on this computer to copy. A link to a host here carries them as themselves.
 */
export const failureTypesOnThisMachine: FailureTypes = {
  ClaudeUnavailableError,
  CodexUnavailableError,
  NoCodexSignInOnThisComputerError,
}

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

/** What one launch on the app's machine starts on, as the app prepared it: plain values only. */
export interface StartsOn {
  /** The connection's saved key; none: the sign-in on this machine. */
  readonly apiKey?: string | null
  /** The login the app read for this launch, once, when there is no key. */
  readonly login?: string | null
  /** What a person reads when Claude has nothing to run on, in the app's words. */
  readonly whyNoLogin?: string
}

/** A launch's start, built here from this machine's own sign-in readers and what the app gave. */
function startOnThisMachine(
  provider: Provider,
  on: StartsOn,
): ProviderStarts[keyof ProviderStarts] {
  if (provider === 'codex') {
    return {
      ...(on.apiKey ? { apiKey: on.apiKey } : {}),
      authHealth: codexAuthHealth,
      signIn: codexSignInAsRead,
    } satisfies CodexStart
  }
  return {
    apiKeyProvider: () => on.apiKey ?? null,
    launchTokenProvider: () => on.login ?? null,
    authTokenProviderAsync: claudeKeychainTokenProviderAsync(),
    whyNoLogin: () => on.whyNoLogin ?? whyNoClaudeLogin(),
  } satisfies ClaudeStart
}

/**
 * The agent host inside the app: the receiver a server runs, joined to the app by an in-memory
 * link instead of ssh. It builds every runtime on this machine; the app gets the same proxy a
 * server's conversation gets, told that its host runs here.
 */
export function theAppsHost(programs: HostPrograms) {
  const toHost = new PassThrough()
  const toApp = new PassThrough()
  const app = new RemoteLink(toApp, toHost)
  const builder = agentHost(programs)
  turnOperations({
    runtimeFor: (provider, startsOn) =>
      builder.runtimeFor(
        provider as keyof ProviderStarts,
        startOnThisMachine(provider, (startsOn ?? {}) as StartsOn),
      ),
    onTheAppsMachine: true,
  }).bind(new RemoteLink(toHost, toApp))
  return {
    /** A runtime whose launches each start on what `startsOn` reads at that launch. */
    runtimeFor: (provider: Provider, startsOn: () => StartsOn | Promise<StartsOn>): AgentRuntime =>
      createRemoteRuntime(provider, app, {
        onTheAppsMachine: true,
        failureTypes: failureTypesOnThisMachine,
        startsOn,
      }),
  }
}
