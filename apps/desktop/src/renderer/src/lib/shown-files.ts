import type { InjectionKey } from 'vue'
import type { DocumentShownEvent } from '../../../shared/person-documents'

/** A file, folder or web address an agent showed in one answer, with what it said of it then. */
export type ShownFile = Omit<DocumentShownEvent, 'type'>

/** Why a press on a shown file led nowhere. */
export type ShownFailure = 'gone' | 'server-unavailable' | 'failed'

/** What a conversation can do with the files shown in it. */
export interface ShownFilesHere {
  readonly canOpen: boolean
  readonly canReveal: boolean
  /** By document, how the last press on it ended when it led nowhere. */
  readonly failures: ReadonlyMap<string, ShownFailure>
  open(file: ShownFile): Promise<void>
  reveal(document: string): Promise<void>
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

/** The kind a line begins with: a word, and the sprite's symbol for it. */
export function shownKind(file: ShownFile): { word: string; glyph: string } {
  const form: string = file.form
  if (form === 'folder') return { word: 'Folder', glyph: '#i-folder' }
  if (file.document === null) return { word: 'Link', glyph: '#i-open' }
  const dot = file.name.lastIndexOf('.')
  return {
    word: dot > 0 ? file.name.slice(dot + 1).toUpperCase() : 'File',
    glyph: `#i-${GLYPHS.find(([names]) => names.test(file.name))?.[1] ?? 'file'}`,
  }
}
