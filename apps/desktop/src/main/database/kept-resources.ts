import type { ResourceRow } from '../db/session-store'
import type { ResourceToKeep } from './work-replies'

export interface KeptResources {
  /**
   * Resources kept as one write, all or none, each under the id its caller minted. Answers each
   * row, in the order given.
   */
  keepResources(resources: readonly ResourceToKeep[], at: number): Promise<readonly ResourceRow[]>
}
