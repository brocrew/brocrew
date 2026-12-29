import type { InjectionKey } from 'vue'
import {
  notFoundSays,
  type DocumentOpens,
  type DocumentShownEvent,
} from '../../../shared/person-documents'
import { OPEN_ON_YOUR_COMPUTER } from '../../../shared/phone-files'

/** A file, folder or web address an agent showed in one answer, with what it said of it then. */
export type ShownFile = Omit<DocumentShownEvent, 'type'>

/** Why a press on a shown file led nowhere. */
export type ShownFailure =
  'gone' | 'server-unavailable' | 'not-readable-there' | 'failed' | 'on-your-computer' | 'silent'

/** What a press needs to know of a file, from an answer or from a list. */
interface OpensHere {
  readonly id: string
  readonly title: string
  readonly opens: DocumentOpens
  /** Its full path, where the press knows it. */
  readonly path?: string
}

export const SHOWN_FAILURE_SAYS: Readonly<Record<ShownFailure, string>> = {
  gone: notFoundSays(),
  'server-unavailable': 'Server unavailable.',
  'not-readable-there': "Couldn't read this file on its server. Ask the agent.",
  failed: "Couldn't open this file.",
  'on-your-computer': OPEN_ON_YOUR_COMPUTER,
  silent: 'Connection lost.',
}

/** Whether only the agent, or the computer, can help: pressing again would lead nowhere. */
export const isForTheAgent = (failure: ShownFailure): boolean =>
  failure === 'gone' || failure === 'not-readable-there' || failure === 'on-your-computer'

/**
 * Opens a file of a conversation beside this page, on a phone, whose browser shows it; answers why
 * it did not. In the press itself, since a browser may block a page that opens later.
 */
export const OPENS_BESIDE: InjectionKey<
  (file: { readonly conversation: string; readonly path: string }) => ShownFailure | null
> = Symbol('opens a file beside this page')

/** What a conversation can do with the files shown in it. */
export interface ShownFilesHere {
  readonly canOpen: boolean
  /** Every file opens beside this page: there is no preview here. */
  readonly beside: boolean
  readonly canReveal: boolean
  /** By document, how the last press on it ended when it led nowhere. */
  readonly failures: ReadonlyMap<string, ShownFailure>
  /** The document a press is opening. */
  readonly opening: string | null
  open(file: OpensHere): Promise<void>
  reveal(document: string): Promise<void>
  /** For a page already open here; answers why it did not open there. */
  openInBrowser(document: string): Promise<ShownFailure | null>
}

export const SHOWN_FILES: InjectionKey<ShownFilesHere> = Symbol('the files shown here')

/** What tells one shown from another: its document, or the web address it is. */
export const shownKey = (file: Pick<ShownFile, 'document' | 'path'>): string =>
  file.document ?? file.path

/** One line per file in an answer: shown again in it, the file keeps its place and its New. */
export function withShown(files: readonly ShownFile[], next: ShownFile): readonly ShownFile[] {
  const before = files.find((one) => shownKey(one) === shownKey(next))
  if (before === undefined) return [...files, next]
  const both = { ...before, ...next, isNew: before.isNew || next.isNew }
  return files.map((one) => (one === before ? both : one))
}

/** A web address without a title of its own is told by its host and path. */
export const shownTitle = (file: ShownFile): string =>
  file.document === null ? file.title.replace(/^https?:\/\/|\/$/gi, '') : file.title

/** New with what the file is for, Updated with what changed, or neither. */
export function shownSays(file: ShownFile): { mark: string; words: string | undefined } | null {
  if (file.isNew) return { mark: 'New', words: file.about }
  return file.words === undefined ? null : { mark: 'Updated', words: file.words }
}

const GLYPHS: readonly (readonly [RegExp, string])[] = [
  [/\.(png|jpe?g|gif|webp|svg|heic|avif|bmp|tiff?)$/i, 'image'],
  [/\.pdf$/i, 'book'],
  [/\.(zip|t?gz|tar|7z|rar)$/i, 'archive'],
  [/\.(app|exe|msi|dmg|pkg|appimage|deb|rpm)$/i, 'cube'],
]

/** The kind a file's row begins with: a word, and the sprite's symbol for it. */
export function fileKind(file: {
  readonly form?: string | null
  readonly name: string
  /** Null for a web address, which is no document. */
  readonly document?: string | null
}): { word: string; glyph: string } {
  if (file.form === 'folder') return { word: 'Folder', glyph: '#i-folder' }
  if (file.document === null) return { word: 'Link', glyph: '#i-open' }
  const dot = file.name.lastIndexOf('.')
  return {
    word: dot > 0 ? file.name.slice(dot + 1).toUpperCase() : 'File',
    glyph: `#i-${GLYPHS.find(([names]) => names.test(file.name))?.[1] ?? 'file'}`,
  }
}
