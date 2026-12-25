import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { OFFERED_PROVIDERS, SUPPORTED_PROVIDERS, type Provider } from '@brobot2/shared'
import { providerDefinitions } from '../providers/index'

import {
  discoverSessionsIn,
  type DiscoveredSession,
  type ProviderDescription,
  type SkippedSession,
} from './discover-sessions'

/**
 * The user's own provider homes (~/.claude, ~/.codex) and the sessions in them; this module
 * only reads them. Sessions found here carry no profile, and the store treats an adopted row
 * with no profile as found in the user's home and not reopenable from the app.
 */

/** One of the user's own provider homes, owned by no profile. */
export interface UserProviderHome {
  provider: Provider
  path: string
}

export function userProviderHomePath(provider: Provider, env = process.env): string {
  return providerDefinitions[provider].discovery.userHome(env, homedir)
}

/** Only of providers this build offers, and only the homes whose path exists. */
export function userProviderHomes(env = process.env): UserProviderHome[] {
  return OFFERED_PROVIDERS.map((provider) => ({
    provider,
    path: userProviderHomePath(provider, env),
  })).filter((home) => existsSync(home.path))
}

/**
 * profileId is always null because no profile owns this home. An adopted row with a null
 * profile is how the store and providerHomeFor recognise a user-home session.
 */
export interface UserHomeSession extends Omit<DiscoveredSession, 'profileId'> {
  profileId: null
  /** Transcript file size on disk. */
  bytes: number
}

export interface UserHomeDiscovery {
  found: UserHomeSession[]
  skipped: SkippedSession[]
}

/**
 * profileId is set to null on output because discoverSessionsIn stamps whatever profile it is
 * given, and this home has none.
 */
export function discoverUserHomeSessions(
  homes: UserProviderHome[] = userProviderHomes(),
): UserHomeDiscovery {
  const found: UserHomeSession[] = []
  const skipped: SkippedSession[] = []

  for (const home of homes) {
    // discoverSessionsIn requires a profile id. This placeholder is replaced with null below.
    const discovery = discoverSessionsIn(home.provider, home.path, 'user-home')
    skipped.push(...discovery.skipped)
    for (const session of discovery.found) {
      const bytes = sizeOf(session.path)
      // A transcript that vanished between being listed and being measured is gone, not empty.
      if (bytes === null) {
        skipped.push({
          provider: session.provider,
          path: session.path,
          reason: 'its transcript disappeared while it was being read',
        })
        continue
      }
      found.push({ ...session, profileId: null, bytes })
    }
  }

  return { found, skipped }
}

function sizeOf(path: string): number | null {
  try {
    return statSync(path).size
  } catch {
    return null
  }
}

export async function indexedHomeDescriptions(): Promise<Map<string, ProviderDescription>> {
  const described = new Map<string, ProviderDescription>()
  for (const provider of SUPPORTED_PROVIDERS) {
    const next = await providerDefinitions[provider].discovery.descriptions?.()
    if (next) for (const [id, value] of next) described.set(id, value)
  }
  return described
}
