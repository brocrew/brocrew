<<<<<<< 22b090dd187313cabf0af2ca11f90b2d15a3ca12
import { moduleFacts } from '../provider-facts'
import { codexFacts } from './registration'
=======
import { additionalConnectionId, type ProviderConnection } from '@brobot2/shared'
import { authPolicy } from './auth-policy'
import { keptRules } from './kept-rules'
import { skills } from './skills'
import { snapshot } from './snapshot'
import { instructions } from './instructions'
import { memory } from './memory'
import { transcripts } from './transcripts'
import { discovery } from './discovery'
>>>>>>> 05db785730d7440443a8fa75df7fe8aca15feff8
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AuthUnavailableError, provisionProviderHome, type AgentRuntime } from '@brobot2/runtime'
import {
  aCodexSignInIsKept,
  codexAccountIn,
  codexAuthHealth,
  codexSignInIsKeptAsAFile,
  codexSignInHome,
  makeRoomForACodexSignIn,
  shareCodexSignIn,
  CodexRuntime,
  createSpawnTransportFactory,
  ensureCodexMemoryConfig,
  probeCodexAuthInHome,
  removeStaleCodexPermissionConfig,
  startCodexLogin,
  type TransportFactory,
} from '@brobot2/runtime/codex'
import { ApiKeyUnreadableError } from '../../../shared/api-key-error'
import { prepareStateHome } from '../home'
import type {
  HomeAuthOperations,
  ProviderHomePaths,
  ProvisionHome,
  ProviderHomeStrategy,
  ProviderModule,
} from '../module'
import type { CodexKeySeam } from './types'

export interface CodexRuntimeSeams {
  readonly command: () => string
}
export interface CodexHomeSeams {
  readonly provisionHome?: ProvisionHome
  readonly provisionCodexAuth?: (home: string) => void | Promise<void>
  readonly key?: CodexKeySeam
}
export interface CodexAuthSeams {
  readonly command: () => string
  readonly key?: CodexKeySeam
}

const CODEX_KEY_STAMP = 'brobot-api-key-login.json'

/** Shown where this computer refused the links that let agents share one sign-in file. */
const TURN_ON_DEVELOPER_MODE = 'Turn on Windows Developer Mode to share one sign-in.'

function isPresent(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  )
}

async function codexKeyStampOf(home: string): Promise<{ setAt: number | null } | null> {
  try {
    const read = JSON.parse(await readFile(join(home, CODEX_KEY_STAMP), 'utf8')) as {
      setAt?: unknown
    }
    return typeof read.setAt === 'number' || read.setAt === null ? { setAt: read.setAt } : null
  } catch {
    return null
  }
}

export function bringTheCodexKeyTo(
  home: string,
  codexKey: CodexKeySeam,
): Promise<'the-key' | 'its-login'> {
  const before = keyChangesInFlight.get(home) ?? Promise.resolve()
  const mine = before.catch(() => undefined).then(() => bringTheCodexKeyToNow(home, codexKey))
  const settled = mine.then(
    () => undefined,
    () => undefined,
  )
  keyChangesInFlight.set(home, settled)
  void settled.then(() => {
    if (keyChangesInFlight.get(home) === settled) keyChangesInFlight.delete(home)
  })
  return mine
}

const keyChangesInFlight = new Map<string, Promise<void>>()

async function bringTheCodexKeyToNow(
  home: string,
  codexKey: CodexKeySeam,
): Promise<'the-key' | 'its-login'> {
  let current: Awaited<ReturnType<CodexKeySeam['current']>>
  try {
    current = await codexKey.current()
  } catch (error) {
    if (error instanceof ApiKeyUnreadableError)
      throw new AuthUnavailableError('codex', error.message)
    throw error
  }
  const stamp = await codexKeyStampOf(home)
  if (current !== null) {
    if (
      stamp?.setAt != null &&
      stamp.setAt === current.setAt &&
      (await isPresent(join(home, 'auth.json')))
    )
      return 'the-key'
    // The key's login writes this home's own file, never the sign-in its account's agents share.
    const putBack = await makeRoomForACodexSignIn(home)
    const done = await codexKey.change(home, { to: 'the-key', apiKey: current.key })
    if (!done.ok) {
      await putBack()
      throw new AuthUnavailableError('codex', `${done.reason} Try again in a moment.`)
    }
    if (done.authMethod !== 'apikey') {
      throw new AuthUnavailableError(
        'codex',
        'Codex did not take the API key saved under “API key” on the Codex card in Providers. ' +
          'Save it again there, or remove it to use your sign-in instead.',
      )
    }
    await writeFile(join(home, CODEX_KEY_STAMP), `${JSON.stringify({ setAt: current.setAt })}\n`, {
      mode: 0o600,
    })
    return 'the-key'
  }
  if (stamp === null) return 'its-login'
  await leaveTheCodexKeyLogin(home, () => codexKey.change(home, { to: 'no-key' }))
  return 'its-login'
}

async function retireCodexKeyStamp(home: string): Promise<void> {
  try {
    await rm(join(home, CODEX_KEY_STAMP), { force: true })
  } catch (error) {
    console.warn(
      `could not remove an obsolete Codex API-key stamp: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

async function leaveTheCodexKeyLogin(
  home: string,
  logout: () => ReturnType<CodexKeySeam['change']>,
): Promise<void> {
  const account = await codexAccountIn(home)
  if (account !== null && account !== 'api-key') {
    await retireCodexKeyStamp(home)
    return
  }
  const putBack = await makeRoomForACodexSignIn(home)
  const done = await logout()
  await putBack()
  if (!done.ok) throw new AuthUnavailableError('codex', `${done.reason} Try again in a moment.`)
  await retireCodexKeyStamp(home)
}

function signInScope(paths: ProviderHomePaths, connectionId?: string) {
  const own = additionalConnectionId('codex', connectionId)
  return {
    managedRoot:
      own === undefined
        ? paths.managedRoot
        : join(paths.managedRoot, 'connections', Buffer.from(own).toString('hex')),
    ownHome:
      own === undefined
        ? paths.homeOf(paths.defaultProfile)
        : paths.homeOf(paths.defaultProfile, own),
    settingsMayPublish: own === undefined,
  }
}

/** Put a home on the sign-in selected for its connection. */
function share(
  paths: ProviderHomePaths,
  home: string,
  connectionId?: string,
  completedSignInHome?: string,
): ReturnType<typeof shareCodexSignIn> {
  return shareCodexSignIn(home, {
    ...signInScope(paths, connectionId),
    ...(connectionId === undefined ? {} : { authMethod: 'sign-in' as const }),
    completedSignInHome,
  })
}

function codexRuntime(seams: CodexRuntimeSeams, apiKey?: string): AgentRuntime {
  return new CodexRuntime(createSpawnTransportFactory(seams.command()), codexAuthHealth, apiKey)
}

export async function prepareCodexHome(
  paths: ProviderHomePaths,
  profileId: string,
  seams: CodexHomeSeams,
  connectionId?: string,
  legacyKey?: CodexKeySeam,
): Promise<string> {
  const home = await prepareStateHome(paths, profileId, seams.provisionHome, connectionId)

  removeStaleCodexPermissionConfig(home)

  ensureCodexMemoryConfig(home)

  if (legacyKey !== undefined) {
    if ((await bringTheCodexKeyTo(home, legacyKey)) === 'the-key') return home
  } else if ((await codexKeyStampOf(home)) !== null && seams.key !== undefined) {
    const key = seams.key
    await leaveTheCodexKeyLogin(home, () => key.change(home))
  }

  if (seams.provisionCodexAuth) await seams.provisionCodexAuth(home)
  else await share(paths, home, connectionId)
  return home
}

export function codexAuth(paths: ProviderHomePaths, seams: CodexAuthSeams): HomeAuthOperations {
  const transports = (): TransportFactory => createSpawnTransportFactory(seams.command())

  const refuseWhileAKeyIsSaved = (connection?: ProviderConnection): void => {
    if (connection?.authMethod === 'sign-in') return
    if (connection?.authMethod === 'api-key')
      throw new Error(
        'Choose a sign-in connection to copy a machine sign-in; this connection uses an API key.',
      )
    let saved: boolean
    try {
      if (seams.key?.isSaved !== undefined) saved = seams.key.isSaved()
      else {
        const current = seams.key?.current()
        if (current instanceof Promise) {
          void current.catch(() => undefined)
          throw new Error('An asynchronous key reader needs a presence check')
        }
        saved = current != null
      }
    } catch {
      saved = true
    }
    if (saved) {
      throw new Error(
        'An API key is saved for Codex, and it is what Codex runs on. Remove it under “API key” on ' +
          'the Codex card in Providers to use a sign-in instead.',
      )
    }
  }

  const homePathFor = (profileId: string, connectionId?: string): string => {
    paths.assertMayOpen(profileId)
    return connectionId === undefined
      ? paths.homeOf(profileId)
      : paths.homeOf(profileId, connectionId)
  }
  const homeFor = async (profileId: string, connectionId?: string): Promise<string> => {
    const home = homePathFor(profileId, connectionId)
    await provisionProviderHome(paths.managedRoot, home)
    return home
  }
  /** Every Codex agent in a workspace runs on the sign-in BroBot's own home holds. */
  const theSettingsHome = (profileId: string, connectionId?: string): Promise<string> => {
    paths.assertMayOpen(profileId)
    return homeFor(paths.defaultProfile, connectionId)
  }
  return {
    signInHeld: () => aCodexSignInIsKept(signInScope(paths).managedRoot),
    credentialHome(profileId, connection) {
      // The profile's own name is still checked; the sign-in it uses is the workspace's.
      paths.homeOf(profileId)
      return signInScope(paths, connection?.id).ownHome
    },
    async check(profileId, signal, connection) {
      if (connection?.authMethod === 'api-key')
        return { state: 'unknown', reason: 'Use Check key to check this API-key connection.' }
      const scope = signInScope(paths, connection?.id)
      const providerHome = await theSettingsHome(profileId, connection?.id)
      if (!scope.settingsMayPublish) {
        if (!aCodexSignInIsKept(scope.managedRoot))
          return { state: 'absent', reason: 'This profile has no Codex sign-in yet.' }
      }

      const probeHome = scope.settingsMayPublish ? providerHome : codexSignInHome(scope.managedRoot)
      const state = await probeCodexAuthInHome(transports(), probeHome, providerHome, signal)
      if (state.state !== 'usable' || signal?.aborted) return state
      if (state.login === 'api-key') {
        return { ...state, loginBehindTheKey: aCodexSignInIsKept(scope.managedRoot) }
      }
      // Without links, agents' copies are kept in step; Developer Mode gives them one file.
      return codexSignInIsKeptAsAFile(providerHome, scope.managedRoot)
        ? { ...state, hint: TURN_ON_DEVELOPER_MODE }
        : state
    },
    reprovision(profileId, _newerOnly, stillWanted, connection) {
      refuseWhileAKeyIsSaved(connection)
      const home = homePathFor(profileId, connection?.id)
      return provisionProviderHome(paths.managedRoot, home).then(async () => {
        if (stillWanted?.() === false) return 'unchanged'
        return (await share(paths, home, connection?.id)) === 'joined' ? 'replaced' : 'unchanged'
      })
    },
    async signIn(profileId, signal, connection) {
      refuseWhileAKeyIsSaved(connection)
      const providerHome = await theSettingsHome(profileId, connection?.id)
      // Codex writes the new sign-in here while agents keep using the workspace's current one.
      const loginHome = await mkdtemp(join(providerHome, '.login-'))
      const clean = () =>
        rm(loginHome, { recursive: true, force: true }).catch((error: unknown) => {
          console.warn('could not remove the temporary Codex login home:', error)
        })
      let started: Awaited<ReturnType<typeof startCodexLogin>>
      try {
        await writeFile(join(loginHome, 'config.toml'), 'cli_auth_credentials_store = "file"\n')
        started = await startCodexLogin(transports(), loginHome, providerHome, signal)
      } catch (error) {
        await clean()
        throw error
      }
      const { login, start } = started
      const completed = login.completed().then(async (outcome) => {
        try {
          if (outcome.success) {
            await share(paths, providerHome, connection?.id, loginHome)
            await retireCodexKeyStamp(providerHome)
          }
          return outcome
        } finally {
          await login.cancel().finally(clean)
        }
      })
      return {
        authUrl: start.authUrl,
        completed,
        async cancel() {
          await login.cancel()
          await completed.catch(() => undefined)
        },
      }
    },
    // One sign-in per workspace is shared, never copied: a refused one is signed in again.
    replaceARefusedCopy: () => Promise.resolve('not-tried'),
  }
}

export interface CodexModuleSeams {
  readonly program?: import('../program-policy').ProviderProgramOperations
  readonly runtime: CodexRuntimeSeams
  readonly home: CodexHomeSeams
  readonly auth: CodexAuthSeams
}

export const codexModuleFactory = {
  runtime:
    (seams: CodexRuntimeSeams): (() => AgentRuntime) =>
    () =>
      codexRuntime(seams),
  home: (paths: ProviderHomePaths, seams: CodexHomeSeams): ProviderHomeStrategy => ({
    prepare: (profileId, connectionId) => prepareCodexHome(paths, profileId, seams, connectionId),
  }),
  auth: codexAuth,
}

export function createCodexModule(
  paths: ProviderHomePaths,
  seams: CodexModuleSeams,
): ProviderModule {
  return {
    ...(seams.program === undefined ? {} : { program: seams.program }),
    ...moduleFacts(codexFacts),
    createRuntime: codexModuleFactory.runtime(seams.runtime),
    async prepareLaunch(profileId, connection) {
      if (connection === undefined) {
        const home = await prepareCodexHome(paths, profileId, seams.home, undefined, seams.home.key)
        return { home, runtime: codexRuntime(seams.runtime) }
      }
      const reader = seams.home.key
      let current: Awaited<ReturnType<CodexKeySeam['current']>>
      try {
        current = connection?.authMethod === 'sign-in' ? null : ((await reader?.current()) ?? null)
        if (connection?.authMethod === 'api-key' && current === null)
          throw new AuthUnavailableError('codex', 'The selected API key is unavailable')
      } catch (error) {
        if (error instanceof ApiKeyUnreadableError)
          throw new AuthUnavailableError('codex', error.message)
        throw error
      }
      if (current !== null) {
        const home = await prepareStateHome(
          paths,
          profileId,
          seams.home.provisionHome,
          connection.id,
        )
        removeStaleCodexPermissionConfig(home)
        ensureCodexMemoryConfig(home)
        return { home, runtime: codexRuntime(seams.runtime, current.key) }
      }
      const home = await prepareCodexHome(paths, profileId, seams.home, connection.id)
      return { home, runtime: codexRuntime(seams.runtime) }
    },
    home: codexModuleFactory.home(paths, seams.home),
    auth: codexModuleFactory.auth(paths, seams.auth),
  }
}
