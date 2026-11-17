import type { Provider } from '@brobot2/shared'
import type { DiscoveredSession } from '../adopt/discovery-types'

export type DiscoveredSessionSource = Pick<
  DiscoveredSession,
  'provider' | 'sessionId' | 'cwd' | 'profileId' | 'updatedAt' | 'createdAt' | 'child'
>

export interface SessionAdoptionFacts {
  readonly runningSessionIds: readonly string[]
  readonly registered: readonly {
    readonly provider: Provider
    readonly sessionId: string
    readonly cwd: string
  }[]
}

export interface DiscoveredSessionAdoption {
  readonly adopted: 0 | 1
  readonly alreadyKnown: 0 | 1
  readonly named: 0 | 1
  readonly descentsLearned: 0 | 1
}

export interface SessionAdoption {
  adoptDiscoveredSession(
    source: DiscoveredSessionSource,
    current: SessionAdoptionFacts,
  ): Promise<DiscoveredSessionAdoption>
}
