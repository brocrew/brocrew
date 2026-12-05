<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
import { moduleFacts } from '../provider-facts'
import { claudeFacts } from './registration'
import { machineLoginPresence } from './backing-login'
=======
import { keptRules } from './kept-rules'
import { authPolicy } from './auth-policy'
import { askedOnceAMoment, machineLoginHeld, machineLoginPresence } from './backing-login'
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
export { machineLoginPresence } from './backing-login'
import {
  AuthUnavailableError,
  didNotAnswerInTime,
  signInNotCheckedInTime,
  type AgentRuntime,
  type AuthHealth,
  type AuthState,
} from '@brobot2/runtime'
import {
  claudeAuthHealthAsync,
  whyNoClaudeLogin,
  claudeKeychainTokenProviderForALaunch,
  claudeLoginNotRenewed,
  claudeLoginNeedsRenewal,
  claudeCommandIn,
  defaultKeychainReaderForALaunch,
  claudeKeychainTokenProviderAsync,
  claudeLoginState,
  claudeLoginStateWithAKey,
  type ClaudeLoginRenewal,
  ClaudeRuntime,
} from '@brobot2/runtime/claude'
import { ApiKeyUnreadableError } from '../../../shared/api-key-error'
import { prepareStateHome } from '../home'
import type { LoginRenewalOperations, LoginRenewalOutcome } from '@brobot2/runtime/provider-module'
import type {
  HomeAuthOperations,
  ProviderHomePaths,
  ProvisionHome,
  ProviderHomeStrategy,
  ProviderModule,
} from '../module'

export interface ClaudeRuntimeSeams {
  readonly program: () => string
  readonly programFound?: () => string | null
  readonly key?: () => string | null | Promise<string | null>
  readonly managedRoot?: string
  readonly readableFolders?: readonly string[]
  readonly launchLogin?: () => Promise<string | null>
}
export interface ClaudeHomeSeams {
  readonly provisionHome?: ProvisionHome
  readonly health?: () => AuthHealth | Promise<AuthHealth>
  readonly login?: () => Promise<string | null>
  readonly key?: () => string | null | Promise<string | null>
  readonly programFound?: () => string | null
}
export interface ClaudeAuthSeams {
  readonly probeLogin?: (signal?: AbortSignal) => Promise<AuthState>
  readonly platform?: NodeJS.Platform
  readonly loginPresence?: (signal?: AbortSignal) => Promise<boolean | undefined>
  readonly signInHeld?: () => boolean
  readonly key?: () => string | null | Promise<string | null>
  readonly keyStatus?: () => { set: boolean; unreadableReason?: string }
  readonly programFound?: () => string | null
  readonly renewLogin?: (reason?: 'rejected') => Promise<LoginRenewalOutcome>
}

function claudeCommandFor(seams: { readonly programFound?: () => string | null }): () => string {
  return () => claudeCommandIn(seams.programFound?.() ?? null, process.platform)
}

async function claudeHealth(
  apiKey: (() => string | null | Promise<string | null>) | undefined,
  command: () => string,
  login = claudeKeychainTokenProviderForALaunch(),
): Promise<AuthHealth> {
  try {
    return await claudeAuthHealthAsync(
      login,
      apiKey === undefined ? undefined : () => apiKey(),
      command,
    )
  } catch (error) {
    if (error instanceof ApiKeyUnreadableError) return { ok: false, reason: error.message }
    throw error
  }
}

export async function prepareOnTheLogin(
  prepare: () => string | Promise<string>,
  renew: () => Promise<ClaudeLoginRenewal>,

  /** Claude Code as the person runs it in their shell (`claudeCommandIn`), asked only to say it. */
  command: () => string = () => 'claude',
): Promise<{ readonly home: string; readonly loginRenewed: boolean }> {
  const renewal = await renew()
  try {
    return { home: await prepare(), loginRenewed: renewal === 'renewed' }
  } catch (error) {
    if (
      error instanceof AuthUnavailableError &&
      (renewal === 'not-renewed' || renewal === 'not-installed')
    ) {
      throw new AuthUnavailableError(
        'claude',
        claudeLoginNotRenewed(renewal, process.platform, command()),
      )
    }
    throw error
  }
}

export function claudeRuntime(seams: ClaudeRuntimeSeams): AgentRuntime {
  const key = seams.key
  return new ClaudeRuntime(
    undefined,
    undefined,
    seams.launchLogin ?? claudeKeychainTokenProviderForALaunch(),
    claudeKeychainTokenProviderAsync(),
    undefined,
    key === undefined ? undefined : () => key() ?? null,
    undefined,

    () => whyNoClaudeLogin({ command: claudeCommandFor(seams) }),
    seams.program(),
    seams.managedRoot,
    seams.readableFolders,
  )
}

export async function prepareClaudeHome(
  paths: ProviderHomePaths,
  profileId: string,
  seams: ClaudeHomeSeams,
  connectionId?: string,
): Promise<string> {
  const home = await prepareStateHome(paths, profileId, seams.provisionHome, connectionId)

  const key = seams.key
  const health = await (seams.health ?? (() => claudeHealth(key, claudeCommandFor(seams))))()
  if (!health.ok) {
    throw new AuthUnavailableError('claude', health.reason ?? 'Claude machine login unavailable')
  }
  return home
}

export function claudeAuth(paths: ProviderHomePaths, seams: ClaudeAuthSeams): HomeAuthOperations {
  const stateOnTheKey = async (signal?: AbortSignal) => {
    const platform = seams.platform ?? process.platform
    const state = claudeLoginStateWithAKey(undefined, undefined, platform)
    if (platform !== 'darwin') return state
    const behind = await (seams.loginPresence ?? machineLoginPresence)(signal)
    return behind === undefined ? state : { ...state, loginBehindTheKey: behind }
  }
  const renewLogin = seams.renewLogin
  const renewal: LoginRenewalOperations | undefined =
    renewLogin === undefined
      ? undefined
      : {
          launchLabel: 'Claude sign-in renewal',
          renew: renewLogin,
          renewRejected: () => renewLogin('rejected'),
          rejectedTurnContinuation: 'Continue answering the last message.',
          prepare: (prepare, renew) => prepareOnTheLogin(prepare, renew, claudeCommandFor(seams)),
        }
  const claudeRefusal = (verb: string): Error =>
    new Error(
      `Claude sessions run on the API key saved in Providers or on your machine login directly — there is no profile credential to ${verb}.`,
    )
  return {
    ...(renewal === undefined ? {} : { renewal }),
    signInHeld: seams.signInHeld ?? askedOnceAMoment(() => machineLoginHeld(seams.platform)),
    async probe(_profileId, signal, connection) {
      if (connection?.authMethod === 'api-key')
        return { state: 'unknown', reason: 'Use Check key to check this API-key connection.' }
      if (
        connection?.authMethod !== 'sign-in' &&
        (seams.keyStatus?.().set || (await seams.key?.()))
      ) {
        return {
          state: 'unknown',
          reason: 'This check is for the Claude Code sign-in. Use Check key for the saved API key.',
        }
      }
      return (
        seams.probeLogin?.(signal) ?? {
          state: 'unknown',
          reason: 'This app build cannot probe the Claude Code sign-in.',
        }
      )
    },
    credentialHome: (profileId, connection) =>
      connection === undefined ? paths.homeOf(profileId) : paths.homeOf(profileId, connection.id),
    async check(_profileId, signal, connection) {
      if (connection?.authMethod === 'api-key')
        return { state: 'unknown', reason: 'Use Check key to check this API-key connection.' }
      const apiKey = seams.key
      try {
        const status = connection?.authMethod === 'sign-in' ? undefined : seams.keyStatus?.()
        if (status?.set) {
          if (status.unreadableReason !== undefined)
            return { state: 'absent', reason: status.unreadableReason }
          return await stateOnTheKey(signal)
        }
        const keyed =
          connection?.authMethod !== 'sign-in' && status === undefined ? await apiKey?.() : null
        if (keyed) return await stateOnTheKey(signal)
        let login = await defaultKeychainReaderForALaunch('rejects')
        // An expired access token is renewed here as a launch renews it, so a login Claude Code
        // can renew reads as ready and only one it could not renew asks for a sign-in.
        if (seams.renewLogin !== undefined && claudeLoginNeedsRenewal(login, Date.now())) {
          const renewal = await seams.renewLogin()
          if (renewal === 'not-renewed' || renewal === 'not-installed') {
            const platform = seams.platform ?? process.platform
            const reason = claudeLoginNotRenewed(renewal, platform, claudeCommandFor(seams)())
            return { state: 'absent', reason, why: 'expired' }
          }
          login = await defaultKeychainReaderForALaunch('rejects')
        }
        return claudeLoginState(
          () => login,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          claudeCommandFor(seams),
        )
      } catch (error) {
        if (error instanceof ApiKeyUnreadableError) {
          return { state: 'absent', reason: error.message }
        }
        if (didNotAnswerInTime(error)) {
          const reason = signInNotCheckedInTime('The macOS Keychain')
          return { state: 'unknown', reason, timedOut: true }
        }
        throw error
      }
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

export interface ClaudeModuleSeams {
  readonly program?: import('../program-policy').ProviderProgramOperations
  readonly runtime: ClaudeRuntimeSeams
  readonly home: ClaudeHomeSeams
  readonly auth: ClaudeAuthSeams
}

export const claudeModuleFactory = {
  runtime:
    (seams: ClaudeRuntimeSeams): (() => AgentRuntime) =>
    () =>
      claudeRuntime(seams),
  home: (paths: ProviderHomePaths, seams: ClaudeHomeSeams): ProviderHomeStrategy => ({
    prepare: (profileId, connectionId) => prepareClaudeHome(paths, profileId, seams, connectionId),
  }),
  auth: claudeAuth,
}

export function createClaudeModule(
  paths: ProviderHomePaths,
  seams: ClaudeModuleSeams,
): ProviderModule {
  return {
    ...(seams.program === undefined ? {} : { program: seams.program }),
    ...moduleFacts(claudeFacts),
    createRuntime: claudeModuleFactory.runtime(seams.runtime),
    async prepareLaunch(profileId, connection) {
      let key: string | null
      try {
        const readKey = seams.runtime.key ?? seams.home.key
        key = connection?.authMethod === 'sign-in' ? null : ((await readKey?.()) ?? null)
        if (connection?.authMethod === 'api-key' && !key)
          throw new AuthUnavailableError('claude', 'The selected API key is unavailable')
      } catch (error) {
        if (error instanceof ApiKeyUnreadableError)
          throw new AuthUnavailableError('claude', error.message)
        throw error
      }
      const selectedKey = () => key
      // A model list reads through here too, so an expired login is renewed first, as a
      // conversation start renews it; one already renewed reads as not needing it.
      if (key === null) await seams.auth.renewLogin?.()
      const readLogin = seams.home.login ?? claudeKeychainTokenProviderForALaunch()
      let login: Promise<string | null> | undefined
      const selectedLogin = () => (login ??= readLogin())
      const home = await prepareClaudeHome(
        paths,
        profileId,
        {
          ...seams.home,
          key: selectedKey,
          health:
            seams.home.health ??
            (() => claudeHealth(selectedKey, claudeCommandFor(seams.home), selectedLogin)),
        },
        connection?.id,
      )
      return {
        home,
        runtime: claudeRuntime({ ...seams.runtime, key: selectedKey, launchLogin: selectedLogin }),
      }
    },
    home: claudeModuleFactory.home(paths, seams.home),
    auth: claudeModuleFactory.auth(paths, seams.auth),
  }
}
