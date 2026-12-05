import type { AgentRuntime } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { providerAuthFromHomes } from '../providers'
import { homeStrategyFor, legacyAuthOperations, runtimeFactoryFor } from '../providers'
import type { ProviderAuthOps, ProviderHomeSeams, ProviderRuntimeSeams } from '../providers'
import type { ProviderHomePaths } from '@brobot2/runtime/provider-module'
import {
  DEFAULT_PROFILE_ID,
  assertProfileMayBeOpened,
  listProfileIds,
  providerHomesRoot,
  type ProviderHomeIdentity,
} from '../profiles'
import { deriveProviderHome } from './folders'

export { deriveProviderHome }

export type { ProviderAuthOps, ProviderHomeSeams, ProviderRuntimeSeams } from '../providers'

/**
 * The app-layer half of provider-home isolation: the runtime owns the *mechanism*
 * (safe provisioning, sanitized child env, auth bridges) and deliberately leaves
 * path derivation and auth wiring to whoever runs the app. This module is that
 * wiring.
 */

/** Bind the existing pure state paths; no home, credential or profile is created here. */
export function homePathsForProvider(userData: string, provider: Provider): ProviderHomePaths {
  return {
    managedRoot: providerHomesRoot(userData),
    defaultProfile: DEFAULT_PROFILE_ID,
    homeOf: (profileId) => deriveProviderHome(userData, { profileId, provider }),
    profiles: () => listProfileIds(userData),
    assertMayOpen: (profileId) => assertProfileMayBeOpened(profileId, listProfileIds(userData)),
  }
}

export async function prepareProviderHome(
  userData: string,
  identity: ProviderHomeIdentity,
  seams: ProviderHomeSeams = {},
): Promise<string> {
  const strategy = homeStrategyFor(
    identity.provider,
    homePathsForProvider(userData, identity.provider),
    seams,
  )
  return await strategy.prepare(identity.profileId)
}

export function createProviderRuntime(
  provider: Provider,
  seams: ProviderRuntimeSeams,
): AgentRuntime {
  return runtimeFactoryFor(provider, seams)()
}

export function createProviderAuthOps(
  userData: string,
  seams: Omit<ProviderRuntimeSeams, 'claudeProgram'>,
): ProviderAuthOps {
  return providerAuthFromHomes(
    legacyAuthOperations((provider) => homePathsForProvider(userData, provider), seams),
  )
}
