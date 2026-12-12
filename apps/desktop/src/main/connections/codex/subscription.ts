/**
 * The Codex subscription: the workspace's one shared sign-in, which every agent's folder links or
 * copies; its check and its sign-in.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AuthState } from '@brobot2/runtime'
import {
  aCodexSignInIsKept,
  codexAuthHealth,
  codexSignInIsKeptAsAFile,
  createSpawnTransportFactory,
  probeCodexAuthInHome,
  shareCodexSignIn,
  startCodexLogin,
  type CodexStart,
  type TransportFactory,
  codexSignInTagIn,
} from '@brobot2/runtime/codex'
import type { ProviderHomePaths, ProviderSignIn } from '@brobot2/runtime/provider-module'
import type { ConnectionKind } from '../kind'
import { codexSignInAsRead } from './api-key'
import {
  codexKeyStampOf,
  leaveTheCodexKeyLogin,
  retireCodexKeyStamp,
  type CodexKeySeam,
} from './key-login'
import { keepOnePluginCatalog } from './one-plugin-catalog'

/** Shown where this computer refused the links that let agents share one sign-in file. */
const TURN_ON_DEVELOPER_MODE = 'Turn on Windows Developer Mode to share one sign-in.'

/** The start of a program that runs on the sign-in in its folder. */
export const codexStartOnTheFolder: CodexStart = {
  authHealth: codexAuthHealth,
  signIn: codexSignInAsRead,
}

/** Names the login a folder holds, as a conversation's `signInTag` names it. */
export const codexLoginIn = codexSignInTagIn

export interface CodexSubscriptionSeams {
  readonly paths: ProviderHomePaths
  /** Asked only to start a check or a sign-in. */
  readonly command?: () => string
  readonly provisionCodexAuth?: (home: string) => void | Promise<void>
  readonly key?: CodexKeySeam
}

/** Whether the workspace's one Codex sign-in is here. */
export function codexSignInHeld(paths: ProviderHomePaths): boolean {
  return aCodexSignInIsKept(signInScope(paths).managedRoot)
}

export function signInScope(paths: ProviderHomePaths) {
  return { managedRoot: paths.managedRoot, ownHome: paths.homeOf(paths.defaultProfile) }
}

/** Put a home on the workspace's sign-in; one a connection chose replaces a key login there. */
export function share(
  paths: ProviderHomePaths,
  home: string,
  chosen: boolean,
  completedSignInHome?: string,
): ReturnType<typeof shareCodexSignIn> {
  return shareCodexSignIn(home, {
    ...signInScope(paths),
    replacesAKeyLogin: chosen,
    completedSignInHome,
  })
}

/** Put a folder on the sign-in, first leaving a key login an older build made there. */
export async function putOnTheSignIn(
  seams: CodexSubscriptionSeams,
  folder: string,
  chosen: boolean,
): Promise<void> {
  const key = seams.key
  if (key !== undefined && (await codexKeyStampOf(folder)) !== null) {
    await leaveTheCodexKeyLogin(folder, () => key.change(folder))
  }
  if (seams.provisionCodexAuth) await seams.provisionCodexAuth(folder)
  else {
    await share(seams.paths, folder, chosen)
    keepOnePluginCatalog(folder, signInScope(seams.paths).ownHome)
  }
}

const transportsFor = (seams: CodexSubscriptionSeams): TransportFactory =>
  createSpawnTransportFactory(seams.command!())

/** What the sign-in says now; `providerHome` is the settings home of the workspace. */
export async function checkCodexSignIn(
  seams: CodexSubscriptionSeams,
  providerHome: string,
  signal?: AbortSignal,
): Promise<AuthState> {
  const { managedRoot } = seams.paths
  const state = await probeCodexAuthInHome(transportsFor(seams), providerHome, providerHome, signal)
  if (state.state !== 'usable') return state
  if (state.login === 'api-key') {
    const answered = { ...state, notTheProgramLogin: true as const }
    if (signal?.aborted) return answered
    // A key login in the folder, which an older build wrote there, is no sign-in unless the
    // workspace keeps one behind it.
    return aCodexSignInIsKept(managedRoot)
      ? { ...answered, loginBehindTheKey: true }
      : { state: 'absent', reason: 'This profile has no Codex sign-in yet.' }
  }
  if (signal?.aborted) return state
  // Without links, agents' copies are kept in step; Developer Mode gives them one file.
  return codexSignInIsKeptAsAFile(providerHome, managedRoot)
    ? { ...state, hint: TURN_ON_DEVELOPER_MODE }
    : state
}

async function signInThere(
  seams: CodexSubscriptionSeams,
  providerHome: string,
  chosen: boolean,
  signal?: AbortSignal,
): Promise<ProviderSignIn> {
  // Codex writes the new sign-in here while agents keep using the workspace's current one.
  const loginHome = await mkdtemp(join(providerHome, '.login-'))
  const clean = () =>
    rm(loginHome, { recursive: true, force: true }).catch((error: unknown) => {
      console.warn('could not remove the temporary Codex login home:', error)
    })
  let started: Awaited<ReturnType<typeof startCodexLogin>>
  try {
    await writeFile(join(loginHome, 'config.toml'), 'cli_auth_credentials_store = "file"\n')
    started = await startCodexLogin(transportsFor(seams), loginHome, providerHome, signal)
  } catch (error) {
    await clean()
    throw error
  }
  const { login, start } = started
  const completed = login.completed().then(async (outcome) => {
    try {
      if (outcome.success) {
        await share(seams.paths, providerHome, chosen, loginHome)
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
}

export function codexSubscription(
  seams: CodexSubscriptionSeams,
): ConnectionKind<CodexStart> & Required<Pick<ConnectionKind<CodexStart>, 'signIn'>> {
  return {
    id: 'codex-subscription',
    provider: 'codex',
    label: 'Subscription',
    fields: [],
    async prepare(connection) {
      // The made folder, so a launch works out the profile's home once.
      const folder = (await connection.prepareFolder?.()) ?? connection.folder
      await putOnTheSignIn(seams, folder, connection.record !== undefined)
      return codexStartOnTheFolder
    },
    signIn: (connection, signal) =>
      signInThere(seams, connection.folder, connection.record !== undefined, signal),
  }
}
