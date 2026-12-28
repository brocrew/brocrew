/**
 * Claude's launch and sign-in operations by recorded connection, choosing between the two kind
 * pieces. A launch with no recorded connection runs on the saved key when there is one, else on the
 * login.
 */
import { AuthUnavailableError, type AgentRuntime, type AuthHealth } from '@brobot2/runtime'
import {
  claudeAuthHealthAsync,
  claudeKeychainTokenProviderForALaunch,
  type ClaudeLaunch,
} from '@brobot2/runtime/claude'
import type { PreparedConnection, ProviderHomePaths } from '@brobot2/runtime/provider-module'
import { ApiKeyUnreadableError } from '../../../shared/api-key-error'
import { claudeApiKey, NOT_A_SIGN_IN } from './api-key'
import {
  askedOnceAMoment,
  checkClaudeLogin,
  claudeCommandFor,
  claudeSubscription,
  loginRenewal,
  machineLoginHeld,
  probeClaudeLogin,
  whyNoLoginFor,
  type ClaudeSignInSeams,
} from './subscription'
import type { HomeAuthOperations, ProviderHomeStrategy } from '../access'
import { connectionLaunch } from '../prepare'

type KeyReader = (connectionId?: string) => string | null | Promise<string | null>
type PrepareFolder = (profileId: string) => Promise<string>

export interface ClaudeRuntimeConnectionSeams {
  readonly key?: KeyReader
  readonly programFound?: () => string | null
  readonly launchLogin?: () => Promise<string | null>
}
export interface ClaudeHomeSeams {
  readonly health?: () => AuthHealth | Promise<AuthHealth>
  readonly login?: () => Promise<string | null>
  readonly key?: KeyReader
  readonly programFound?: () => string | null
}
export interface ClaudeAuthSeams extends Omit<ClaudeSignInSeams, 'login'> {
  readonly signInHeld?: () => boolean
  readonly key?: KeyReader
}

/** The start of a runtime no connection was prepared for: it reads the key at each launch. */
export function claudeStartAtEachLaunch(seams: ClaudeRuntimeConnectionSeams): ClaudeLaunch {
  const key = seams.key
  return {
    apiKeyProvider: key === undefined ? undefined : () => key() ?? null,
    launchTokenProvider: seams.launchLogin ?? claudeKeychainTokenProviderForALaunch(),
    whyNoLogin: whyNoLoginFor(seams),
  }
}

async function claudeHealth(
  apiKey: KeyReader | undefined,
  command: () => string,
  login: () => string | null | Promise<string | null> = claudeKeychainTokenProviderForALaunch(),
): Promise<AuthHealth> {
  try {
    return await claudeAuthHealthAsync(
      async () => login(),
      apiKey === undefined ? undefined : () => apiKey(),
      command,
    )
  } catch (error) {
    if (error instanceof ApiKeyUnreadableError) return { ok: false, reason: error.message }
    throw error
  }
}

async function prepareClaudeHome(
  prepareFolder: PrepareFolder,
  profileId: string,
  seams: ClaudeHomeSeams,
): Promise<string> {
  const home = await prepareFolder(profileId)

  const key = seams.key
  const health = await (seams.health ?? (() => claudeHealth(key, claudeCommandFor(seams))))()
  if (!health.ok) {
    throw new AuthUnavailableError('claude', health.reason ?? 'Claude machine login unavailable')
  }
  return home
}

export function claudeAuth(paths: ProviderHomePaths, seams: ClaudeAuthSeams): HomeAuthOperations {
  const renewal = loginRenewal(seams)
  const claudeRefusal = (verb: string): Error =>
    new Error(
      `Claude sessions run on the API key saved in Providers or on your machine login directly — there is no profile credential to ${verb}.`,
    )
  return {
    ...(renewal === undefined ? {} : { renewal }),
    signInHeld: seams.signInHeld ?? askedOnceAMoment(() => machineLoginHeld(seams.platform)),
    async probe(_profileId, signal, connection) {
      if (connection.authMethod === 'api-key') return NOT_A_SIGN_IN
      return probeClaudeLogin(seams, signal)
    },
    async whoseLogin(signal, connection) {
      if (connection.authMethod === 'api-key') return null
      return (await seams.whoseLogin?.(signal)) ?? null
    },
    credentialHome: (profileId) => paths.homeOf(profileId),
    async check(_profileId, _signal, connection) {
      if (connection.authMethod === 'api-key') return NOT_A_SIGN_IN
      return checkClaudeLogin(seams)
    },
    reprovision() {
      throw claudeRefusal('re-copy')
    },
    async signIn() {
      throw claudeRefusal('sign in')
    },
  }
}

export function claudeHomeStrategy(
  prepareFolder: PrepareFolder,
  seams: ClaudeHomeSeams,
): ProviderHomeStrategy {
  return {
    prepare: (profileId) => prepareClaudeHome(prepareFolder, profileId, seams),
  }
}

export interface ClaudeConnectionSeams {
  readonly runtime: ClaudeRuntimeConnectionSeams
  readonly home: ClaudeHomeSeams
  readonly auth: ClaudeAuthSeams
}

/** The existing Claude kinds and health check, bound to the common launch path. */
export function claudeConnectionLaunch(
  paths: ProviderHomePaths,
  prepareFolder: PrepareFolder,
  seams: ClaudeConnectionSeams,
  runtimeFor: (prepared: PreparedConnection<ClaudeLaunch>) => AgentRuntime,
) {
  const readKey = seams.runtime.key ?? seams.home.key
  const kindSeams = {
    programFound: seams.home.programFound,
    login: seams.home.login,
    renewLogin: seams.auth.renewLogin,
  }
  return connectionLaunch({
    homeOf: (profileId) => paths.homeOf(profileId),
    folder: prepareFolder,
    secret: (id) => readKey?.(id) ?? null,
    kinds: [claudeApiKey(kindSeams), claudeSubscription(kindSeams)],
    async afterPrepare(start) {
      const health = await (
        seams.home.health ??
        (() =>
          claudeHealth(
            start.apiKeyProvider,
            claudeCommandFor(seams.home),
            start.launchTokenProvider,
          ))
      )()
      if (!health.ok) {
        throw new AuthUnavailableError(
          'claude',
          health.reason ?? 'Claude machine login unavailable',
        )
      }
      return { ...start, whyNoLogin: whyNoLoginFor(seams.runtime) }
    },
    runtimeFor,
  })
}
