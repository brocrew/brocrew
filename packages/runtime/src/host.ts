import { PassThrough } from 'node:stream'
import type { Provider } from '@brobot2/shared'
import { RemoteLink } from '@brobot2/shared/remote-link'
import type { AgentRuntime } from './runtime'
import type { FailureTypes } from './remote/errors'
import {
  ClaudeRuntime,
  claudeKeychainTokenProviderAsync,
  claudeLoginNeedsRenewal,
  ClaudeUnavailableError,
  defaultKeychainReaderAsync,
  whyNoClaudeLogin,
  type ClaudeStart,
} from './claude'
import {
  codexAuthHealth,
  CodexRuntime,
  CodexUnavailableError,
  createSpawnTransportFactory,
  NoCodexSignInOnThisComputerError,
  type CodexStart,
} from './codex'
import { createRemoteRuntime } from './remote/runtime'
import { turnOperations } from './remote/server'
import { createOpencodeRuntime, type OpencodeStart } from './opencode'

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
  readonly opencode?: { readonly command: () => string }
  readonly claude?: {
    readonly program: () => string
    readonly managedRoot?: string
    readonly readableFolders?: readonly string[]
  }
  readonly codex?: {
    readonly command: () => string
    /** How the app's connections read a Codex folder's sign-in; absent: none is read. */
    readonly signIn?: CodexStart['signIn']
  }
}

/** What one launch of each provider runs on: a key or a sign-in, as its connection prepared it. */
export interface ProviderStarts {
  readonly opencode: OpencodeStart
  readonly claude: ClaudeStart | 'default'
  readonly codex: CodexStart
}

/**
 * The common agent host builds each provider's runtime. The app and standalone entry both
 * use it, passing the provider programs from the machine they run on.
 */
export function agentHost(programs: HostPrograms) {
  const build: { [P in keyof ProviderStarts]: (start: ProviderStarts[P]) => AgentRuntime } = {
    opencode: (start) => createOpencodeRuntime(programs.opencode!.command(), start),
    claude: (given) => {
      const claude = programs.claude!
      const start = given === 'default' ? undefined : given
      return new ClaudeRuntime(
        undefined,
        undefined,
        start?.launchTokenProvider,
        start?.authTokenProviderAsync,
        undefined,
        start?.apiKeyProvider,
        undefined,
        start?.whyNoLogin,
        claude.program(),
        claude.managedRoot,
        claude.readableFolders,
        given === 'default' ? 'default' : 'profile',
        start?.loginEnded,
      )
    },
    codex: (given) =>
      new CodexRuntime(
        createSpawnTransportFactory(programs.codex!.command()),
        given.authHealth,
        given.apiKey,
        given.signIn,
      ),
  }
  return {
    runtimeFor<P extends keyof ProviderStarts>(
      provider: P,
      start: ProviderStarts[P],
    ): AgentRuntime {
      return (build[provider] as (start: ProviderStarts[P]) => AgentRuntime)(start)
    },
  }
}

/** What one launch on the app's machine starts on, as the app prepared it: plain values only. */
export interface StartsOn {
  /** The OpenAI-compatible address a model connection owns. */
  readonly baseUrl?: string
  /** The connection's saved key; none: the sign-in on this machine. */
  readonly apiKey?: string | null
  /** The login the app read for this launch, once, when there is no key. */
  readonly login?: string | null
  /** What a person reads when Claude has nothing to run on, in the app's words. */
  readonly whyNoLogin?: string
}

/** Each launch's start, built here from this machine's own sign-in readers and what the app gave. */
function startsOnThisMachine(programs: HostPrograms): {
  [P in keyof ProviderStarts]: (on: StartsOn) => ProviderStarts[P]
} {
  return {
    opencode: (on) => ({ baseUrl: on.baseUrl!, ...(on.apiKey ? { apiKey: on.apiKey } : {}) }),
    claude: (on) => ({
      apiKeyProvider: () => on.apiKey ?? null,
      launchTokenProvider: () => on.login ?? null,
      authTokenProviderAsync: claudeKeychainTokenProviderAsync(),
      loginEnded: async () =>
        claudeLoginNeedsRenewal(await defaultKeychainReaderAsync(), Date.now()),
      whyNoLogin: () => on.whyNoLogin ?? whyNoClaudeLogin(),
    }),
    codex: (on) => ({
      ...(on.apiKey ? { apiKey: on.apiKey } : {}),
      authHealth: codexAuthHealth,
      signIn: programs.codex?.signIn,
    }),
  }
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
  const starts = startsOnThisMachine(programs)
  turnOperations({
    runtimeFor: (provider, startsOn) => {
      const which = provider as keyof ProviderStarts
      return builder.runtimeFor(which, starts[which]((startsOn ?? {}) as StartsOn))
    },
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
