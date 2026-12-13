import type { DiscoveredSession } from '../adopt/discovery-types'

/** What recording one discovered conversation did. */
type DiscoveredRowRecorded =
  /** The scan already holds it: it may have been named, and its time or descent may have moved. */
  | {
      readonly kind: 'known'
      readonly id: string
      readonly named: boolean
      readonly timestampChanged: boolean
      readonly descentChanged: boolean
    }
  /** A conversation this app is running, which the scan leaves alone. */
  | { readonly kind: 'running' }
  | { readonly kind: 'recorded'; readonly id: string }

/** What one row's record asks of the app around it; each is read as the row is recorded. */
export interface DiscoveredRowTerms {
  /** Whether this app is running the conversation, so the scan must not record a second pointer. */
  isRunning(session: DiscoveredSession): boolean
  /** Whether a row the scan already holds may be named after the launch that wrote it. */
  mayName(id: string): boolean
  /** The id of the row a conversation not yet held is recorded under; asked only when it is. */
  newId(): string
}

/** One discovered conversation, recorded: looked up, named, refreshed or inserted. */
export interface LibraryAdoption {
  recordDiscovered(
    session: DiscoveredSession,
    terms: DiscoveredRowTerms,
  ): Promise<DiscoveredRowRecorded>
}
