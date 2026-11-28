import type { ForestConversation, ForestTask } from '../../shared/the-whole-forest'
import type { LedgerWalk } from '../../shared/question-contracts'
import type { ForestListing, ForestListingAsked } from '../database/forest-listing'

export type ForestedConversation = Omit<
  ForestConversation,
  'running' | 'standsInFor' | 'inItsPlace'
>

export type ForestedNode = ForestedConversation | ForestTask

export interface ForestStore {
  /** One forest reading's conversations, read structurally (`forest-listing.ts`). */
  forestListing(asked: ForestListingAsked): ForestListing
  /**
   * The nodes of the asked conversations that are still in a reading, in the order asked, each
   * parent and giver named as drawn when `drawn` holds it; the others asked are `gone`.
   */
  forestNodesOf(
    conversations: readonly string[],
    drawn: ReadonlySet<string>,
    hidden: readonly string[],
  ): { readonly nodes: LedgerWalk<ForestedNode>; readonly gone: readonly string[] }
}
