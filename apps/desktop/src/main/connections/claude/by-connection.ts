/**
 * Claude's launch and sign-in operations by recorded connection, choosing between the two kind
 * pieces. A launch with no recorded connection runs on the saved key when there is one, else on the
 * login.
 */
import { AuthUnavailableError, type AgentRuntime, type AuthHealth } from '@brobot2/runtime'
import {
  claudeAuthHealthAsync,
  claudeKeychainTokenProviderAsync,
  claudeKeychainTokenProviderForALaunch,
  type ClaudeStart,
} from '@brobot2/runtime/claude'
import type { PreparedConnection, ProviderHomePaths } from '@brobot2/runtime/provider-module'
import type { ProviderConnection } from '@brobot2/shared'
import { ApiKeyUnreadableError } from '../../../shared/api-key-error'
import { claudeApiKey, NOT_A_SIGN_IN, readClaudeKey, stateOnTheKey } from './api-key'
import {
  askedOnceAMoment,
  checkClaudeLogin,
  claudeCommandFor,
  claudeLoginUnread,
  claudeSubscription,
  loginRenewal,
  machineLoginHeld,
  probeClaudeLogin,
  whyNoLoginFor,
  type ClaudeSignInSeams,
} from './subscription'
import type { HomeAuthOperations, ProviderHomeStrategy } from '../access'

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
  readonly loginPresence?: (signal?: AbortSignal) => Promise<boolean | undefined>
  readonly signInHeld?: () => boolean
  readonly key?: KeyReader
  readonly keyStatus?: () => { set: boolean; unreadableReason?: string }
}

/** The start of a runtime no connection was prepared for: it reads the key at each launch. */
export function claudeStartAtEachLaunch(seams: ClaudeRuntimeConnectionSeams): ClaudeStart {
  const key = seams.key
  return {
    apiKeyProvider: key === undefined ? undefined : () => key() ?? null,
    launchTokenProvider: seams.launchLogin ?? claudeKeychainTokenProviderForALaunch(),
    authTokenProviderAsync: claudeKeychainTokenProviderAsync(),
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
      if (connection?.authMethod === 'api-key') return NOT_A_SIGN_IN
      if (
        connection?.authMethod !== 'sign-in' &&
        (seams.keyStatus?.().set || (await seams.key?.()))
      ) {
        return {
          state: 'unknown',
          reason: 'This check is for the Claude Code sign-in. Use Check key for the saved API key.',
        }
      }
      return probeClaudeLogin(seams, signal)
    },
    credentialHome: (profileId) => paths.homeOf(profileId),
    async check(_profileId, signal, connection) {
      if (connection?.authMethod === 'api-key') return NOT_A_SIGN_IN
      const apiKey = seams.key
      try {
        const status = connection?.authMethod === 'sign-in' ? undefined : seams.keyStatus?.()
        if (status?.set) {
          if (status.unreadableReason !== undefined)
            return { state: 'absent', reason: status.unreadableReason }
          return await stateOnTheKey(seams, signal)
        }
        const keyed =
          connection?.authMethod !== 'sign-in' && status === undefined ? await apiKey?.() : null
        if (keyed) return await stateOnTheKey(seams, signal)
      } catch (error) {
        if (error instanceof ApiKeyUnreadableError) {
          return { state: 'absent', reason: error.message }
        }
        return claudeLoginUnread(error)
      }
      return checkClaudeLogin(seams)
    },
    reprovision() {
      throw claudeRefusal('re-copy')
    },
    async signIn() {
      throw claudeRefusal('sign in')
    },
    async replaceARefusedCopy() {
      return 'not-tried'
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

/** One launch on one connection: its start value, then its folder, then the provider's runtime. */
export async function prepareClaudeLaunch(
  paths: ProviderHomePaths,
  prepareFolder: PrepareFolder,
  seams: ClaudeConnectionSeams,
  runtimeFor: (prepared: PreparedConnection<ClaudeStart>) => AgentRuntime,
  profileId: string,
  connection?: ProviderConnection,
): Promise<{ readonly home: string; readonly runtime: AgentRuntime }> {
  const readKey = seams.runtime.key ?? seams.home.key
  const signIn = connection?.authMethod === 'sign-in'
  const selectedByConnection = connection?.authMethod === 'api-key'
  // With no recorded connection the saved key is read once here, and decides the kind.
  const found = signIn || selectedByConnection ? null : await readClaudeKey(readKey)
  const itsKey = (): string | null | Promise<string | null> => readKey?.(connection?.id) ?? null
  const kindSeams = {
    programFound: seams.home.programFound,
    login: seams.home.login,
    renewLogin: seams.auth.renewLogin,
  }
  const keyed = selectedByConnection || Boolean(found)
  const kind = keyed ? claudeApiKey(kindSeams) : claudeSubscription(kindSeams)
  const start = await kind.prepare({
    record: connection,
    // Named only when a kind asks: a refused key reads and creates nothing else.
    get folder() {
      return paths.homeOf(profileId)
    },
    secret: selectedByConnection ? itsKey : () => found,
  })
  const folder = await prepareClaudeHome(prepareFolder, profileId, {
    ...seams.home,
    key: start.apiKeyProvider,
    health:
      seams.home.health ??
      (() =>
        claudeHealth(
          start.apiKeyProvider,
          claudeCommandFor(seams.home),
          start.launchTokenProvider,
        )),
  })
  const runtime = runtimeFor({
    connectionId: connection?.id ?? '',
    revision: 0,
    folder,
    start: { ...start, whyNoLogin: whyNoLoginFor(seams.runtime) },
  })
  return { home: folder, runtime }
}
