import type { DocumentForm } from './documents'

/** The first characters of a document's id, which tell it from a file kept for a piece of work. */
const DOCUMENT_ID = 'doc_'

export const namesADocument = (id: string): boolean => id.startsWith(DOCUMENT_ID)

/** Which documents a window lists, and whether their servers are asked before it is answered. */
export type DocumentsAsked = (
  | { readonly scope: 'workspace' }
  | { readonly scope: 'conversation'; readonly conversation: string }
) & { readonly servers?: true }

/**
 * A file an agent put in the person's Files. Only its place is kept, so what is said of the file
 * is what stands there now. One that is not there is left out of the list, and comes back with it.
 */
export interface PersonDocument {
  /** `doc_…` — what `readResource`, `drawResource` and `revealResource` open it by. */
  readonly id: string
  readonly title: string
  readonly name: string
  readonly form: DocumentForm
  /** When the file last changed, epoch ms; null until its server has answered. */
  readonly updatedAt: number | null
  /** The server it is on, by its connection's name; null for this computer. */
  readonly server: string | null
  /** `asking`: its server was not asked for this answer. `unavailable`: it could not be looked at. */
  readonly state: 'ready' | 'asking' | 'unavailable'
  /** Why it could not be looked at, as ssh or the system said it. */
  readonly why?: string
  /** The conversation it was added in; null once that is deleted. */
  readonly conversation: string | null
}
