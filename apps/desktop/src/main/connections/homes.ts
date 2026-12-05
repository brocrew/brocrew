import type { Provider } from '@brobot2/shared'
import type { ProviderHomePaths } from '@brobot2/runtime/provider-module'
import {
  DEFAULT_PROFILE_ID,
  assertProfileMayBeOpened,
  listProfileIds,
  providerHomesRoot,
} from '../profiles'
import { deriveProviderHome } from './folders'

export { deriveProviderHome }

export type { ProviderAuthOps } from './auth-operations'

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
