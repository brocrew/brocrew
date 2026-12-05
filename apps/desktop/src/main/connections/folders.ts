import { join } from 'node:path'
import { profileHome, type ProviderHomeIdentity } from '../profiles'

/**
 * The per-profile home path for one provider, whichever connection runs there: an agent's memory
 * stays when it changes connection. Pure — provisions nothing.
 */
export function deriveProviderHome(userData: string, identity: ProviderHomeIdentity): string {
  return join(profileHome(userData, identity.profileId), identity.provider)
}
