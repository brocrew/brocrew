import type { DocumentForm } from './documents'

/** The first characters of a document's id, which tell it from a file kept for a piece of work. */
const DOCUMENT_ID = 'doc_'

export const namesADocument = (id: string): boolean => id.startsWith(DOCUMENT_ID)

/**
 * What a press on a document does: its preview in the window, the browser for a page of this
 * computer, or its folder for a file with no preview. `nowhere`: such a file is on a server.
 */
export type DocumentOpens = 'preview' | 'browser' | 'folder' | 'nowhere'

/**
 * A file an agent put in the person's Files. Only its place is kept, so what is said of the file
 * is what stands there now. One that is not there is left out of the list, and comes back with it.
 * A server is not asked for a list: whether its file is there is said when it is opened.
 */
export interface PersonDocument {
  /** `doc_…` — what `readResource`, `drawResource`, `revealResource` and `openDocument` take. */
  readonly id: string
  readonly title: string
  /** What it is for, in an agent's words. */
  readonly about: string | null
  readonly name: string
  /** Its full path, on the computer or server it is on. */
  readonly path: string
  readonly form: DocumentForm
  readonly opens: DocumentOpens
  /** When the file last changed, epoch ms; null for one on a server. */
  readonly updatedAt: number | null
  /** The server it is on, by its connection's name; null for this computer. */
  readonly server: string | null
  /**
   * The conversations it was shown in, the one that showed it last first. One deleted since is not
   * among them.
   */
  readonly conversations: readonly string[]
  /** When it was last shown, epoch ms. */
  readonly shownAt: number
}

/**
 * An agent showed the person a document, written into its conversation where it did. What it says
 * is what was said then: a later title or a file that is gone changes no line already there.
 */
export interface DocumentShownEvent {
  type: 'document_shown'
  /** `doc_…` — {@link PersonDocument.id}; null for a web address, which is in no list. */
  document: string | null
  /** The web address shown, whole. */
  address?: string
  title: string
  about?: string
  name: string
  path: string
  form: DocumentForm
  opens: DocumentOpens
  server: string | null
  /** It came into the person's Files with this one. */
  isNew: boolean
  /** What the agent said had changed. Without it, one shown again is not called updated. */
  words?: string
}

export type DocumentOpened =
  { readonly ok: true } | { readonly ok: false; readonly reason: 'gone' | 'not-here' | 'failed' }
