/**
 * Codex's launch and sign-in operations by recorded connection, choosing between the two kind
 * pieces. A launch with no recorded connection runs on the saved key when there is one, else on the
 * sign-in.
 */
import { provisionProviderHome, type AgentRuntime } from '@brobot2/runtime'
import { aCodexSignInIsKept, type CodexStart } from '@brobot2/runtime/codex'
import type { PreparedConnection, ProviderHomePaths } from '@brobot2/runtime/provider-module'
import type { ProviderConnection } from '@brobot2/shared'
import { codexApiKey, NOT_A_CODEX_SIGN_IN, readCodexKey } from './api-key'
import type { CodexKeySeam } from './key-login'
import {
  checkCodexSignIn,
  codexSubscription,
  putOnTheSignIn,
  share,
  signInScope,
} from './subscription'
import type { HomeAuthOperations, ProviderHomeStrategy } from '../access'

/** The folder a connection runs in, made ready with the program's own settings. */
type PrepareFolder = (profileId: string) => Promise<string>

export interface CodexHomeSeams {
  readonly provisionCodexAuth?: (home: string) => void | Promise<void>
  readonly key?: CodexKeySeam
}
export interface CodexAuthSeams {
  readonly command: () => string
  readonly key?: CodexKeySeam
}
export interface CodexConnectionSeams {
  readonly home: CodexHomeSeams
  readonly auth: CodexAuthSeams
}

export async function prepareCodexHome(
  paths: ProviderHomePaths,
  prepareFolder: PrepareFolder,
  profileId: string,
  seams: CodexHomeSeams,
  /** Whether a sign-in connection chose this home. */
  chosen = false,
): Promise<string> {
  const home = await prepareFolder(profileId)
  await putOnTheSignIn({ ...seams, paths }, home, chosen)
  return home
}

export function codexAuth(paths: ProviderHomePaths, seams: CodexAuthSeams): HomeAuthOperations {
  const subscriptionSeams = { paths, command: seams.command, key: seams.key }
  const subscription = codexSubscription(subscriptionSeams)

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

  const homePathFor = (profileId: string): string => {
    paths.assertMayOpen(profileId)
    return paths.homeOf(profileId)
  }
  const homeFor = async (profileId: string): Promise<string> => {
    const home = homePathFor(profileId)
    await provisionProviderHome(paths.managedRoot, home)
    return home
  }
  /** Every Codex agent in a workspace runs on the sign-in BroBot's own home holds. */
  const theSettingsHome = (profileId: string): Promise<string> => {
    paths.assertMayOpen(profileId)
    return homeFor(paths.defaultProfile)
  }
  return {
    signInHeld: () => aCodexSignInIsKept(paths.managedRoot),
    credentialHome(profileId) {
      // The profile's own name is still checked; the sign-in it uses is the workspace's.
      paths.homeOf(profileId)
      return signInScope(paths).ownHome
    },
    async check(profileId, signal, connection) {
      if (connection?.authMethod === 'api-key') return NOT_A_CODEX_SIGN_IN
      const folder = await theSettingsHome(profileId)
      return checkCodexSignIn(subscriptionSeams, folder, signal)
    },
    reprovision(profileId, _newerOnly, stillWanted, connection) {
      refuseWhileAKeyIsSaved(connection)
      const home = homePathFor(profileId)
      return provisionProviderHome(paths.managedRoot, home).then(async () => {
        if (stillWanted?.() === false) return 'unchanged'
        return (await share(paths, home, connection !== undefined)) === 'joined'
          ? 'replaced'
          : 'unchanged'
      })
    },
    async signIn(profileId, signal, connection) {
      refuseWhileAKeyIsSaved(connection)
      const folder = await theSettingsHome(profileId)
      return subscription.signIn({ record: connection, folder, secret: () => null }, signal)
    },
    // One sign-in per workspace is shared, never copied: a refused one is signed in again.
    replaceARefusedCopy: () => Promise.resolve('not-tried'),
  }
}

export function codexHomeStrategy(
  paths: ProviderHomePaths,
  prepareFolder: PrepareFolder,
  seams: CodexHomeSeams,
): ProviderHomeStrategy {
  return {
    prepare: (profileId) => prepareCodexHome(paths, prepareFolder, profileId, seams),
  }
}

/** One launch on one connection: its key or its folder's sign-in, then the provider's runtime. */
export async function prepareCodexLaunch(
  paths: ProviderHomePaths,
  prepareFolder: PrepareFolder,
  seams: CodexConnectionSeams,
  runtimeFor: (prepared: PreparedConnection<CodexStart>) => AgentRuntime,
  profileId: string,
  connection?: ProviderConnection,
): Promise<{ readonly home: string; readonly runtime: AgentRuntime }> {
  const on = (folder: string, start: CodexStart) => ({
    home: folder,
    runtime: runtimeFor({ connectionId: connection?.id ?? '', revision: 0, folder, start }),
  })
  const reader = seams.home.key
  // The saved key is read before any folder is made, and a refused one creates nothing.
  const found =
    connection?.authMethod === 'sign-in'
      ? null
      : await readCodexKey(async () => (await reader?.current(connection?.id)) ?? null)
  if (connection?.authMethod === 'api-key' || found !== null) {
    const start = await codexApiKey().prepare({
      record: connection,
      folder: '',
      secret: () => found?.key ?? null,
    })
    return on(await prepareFolder(profileId), start)
  }
  const folder = await prepareFolder(profileId)
  const start = await codexSubscription({ ...seams.home, paths }).prepare({
    record: connection,
    folder,
    secret: () => null,
  })
  return on(folder, start)
}
