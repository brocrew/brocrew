import type { DocumentForm } from './documents'

/** The first characters of a document's id, which tell it from a file kept for a piece of work. */
const DOCUMENT_ID = 'doc_'

export const namesADocument = (id: string): boolean => id.startsWith(DOCUMENT_ID)

/** What an agent shows a person: a file, by what it is, or a folder or a web address. */
export type PersonDocumentForm = DocumentForm | 'folder' | 'address'

/**
 * What a press on a document does: its preview in the window, the browser for a web address, or
 * the file manager for a folder and for a file with no preview. `nowhere`: such a one is on a
 * server.
 */
export type DocumentOpens = 'preview' | 'browser' | 'folder' | 'nowhere'

/**
 * A file or folder an agent put in the person's Files. Only its place is kept, so what is said of
 * it is what stands there now. One that is not there is left out of the list, and comes back with it.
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
  readonly form: PersonDocumentForm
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
  /** When this file was first shown, and when a later show last said what changed. */
  readonly firstShownAt?: number
  readonly changedShownAt?: number
}

/**
 * An agent showed the person something, written into its conversation where it did. What it says
 * is what was said then: a later title or a file that is gone changes no line already there. A web
 * address stands here alone, and is in no list of files.
 */
export interface DocumentShownEvent {
  type: 'document_shown'
  /** `doc_…` — {@link PersonDocument.id}; null for a web address, which is in no list. */
  document: string | null
  title: string
  about?: string
  name: string
  /** The full path, or the whole web address: http or https. */
  path: string
  form: PersonDocumentForm
  opens: DocumentOpens
  server: string | null
  /** It is shown for the first time in the workspace. */
  isNew: boolean
  /** What the agent said had changed. Without it, one shown again is not called updated. */
  words?: string
}

export type DocumentOpened =
  { readonly ok: true } | { readonly ok: false; readonly reason: 'gone' | 'not-here' | 'failed' }

/**
 * Whether a document is still what was read: the same `as` as its reading, or another. `at` is when
 * its place was last asked, which for one on a server may be a while ago.
 */
export type DocumentNow =
  | { readonly ok: true; readonly as: string; readonly at: number }
  | {
      readonly ok: false
      readonly reason:
        'no-such-resource' | 'gone' | 'unreadable' | 'not-readable-there' | 'server-unavailable'
      readonly at: number
    }

/** What is said of a file or folder that is not there. One the person attached has no agent to ask. */
export const notFoundSays = (kind: 'file' | 'folder' = 'file', attached = false): string =>
  `${kind === 'file' ? 'File' : 'Folder'} not found.${attached ? '' : ' Ask the agent.'}`
