import type { RulesAuthor } from './own-instructions'
import type { ActedBy } from './who-did-it'

const OWN_NOTES_CHARACTERS = 4000

export interface OwnNotesBaseline {
  readonly expectedVersion: number
}

/** One note saved: `noteId` null adds a note, `text` null removes the note. */
export interface OwnNoteSave extends OwnNotesBaseline {
  readonly noteId: string | null
  readonly title: string
  readonly text: string | null
  readonly why: string
}

/** Who made a version of the notes, when and why. */
export interface OwnNotesChange {
  readonly version: number
  readonly by: ActedBy
  /** Null for a person's edit; an agent's name is captured at the write. */
  readonly author: RulesAuthor | null
  readonly reason: string
  /** The version an Undo went back to; null for any other change. */
  readonly restoredFromVersion: number | null
  readonly writtenAt: number
}

/** A version with every note joined into one page, as a launch and older builds read it. */
export interface OwnNotesVersion extends OwnNotesChange {
  readonly text: string
}

/** One note as it is now, with the version that last changed its title or text. */
export interface KeptOwnNote {
  readonly id: string
  readonly title: string
  readonly text: string
  readonly change: OwnNotesChange
}

/** What one version did to one note; `null` is a note that did not exist. */
export interface OwnNoteHistoryEntry {
  readonly change: OwnNotesChange
  readonly id: string
  readonly title: string
  readonly before: string | null
  readonly after: string | null
}

export interface OwnNotesReading {
  readonly profile: string
  /** The newest version; zero before any. */
  readonly version: number
  readonly notes: readonly KeptOwnNote[]
  /** Newest first. */
  readonly history: readonly OwnNoteHistoryEntry[]
}

export interface OwnNotesUnread {
  readonly seenThrough: number
  readonly newestAgentVersion: number
  readonly unread: boolean
}

/** Code points, consistently with the book's counter; refuse text SQLite cannot preserve. */
export function ownNotesTextFits(text: string): boolean {
  let characters = 0
  for (const character of text) {
    const code = character.charCodeAt(0)
    if (code === 0 || (character.length === 1 && code >= 0xd800 && code <= 0xdfff)) return false
    if (++characters > OWN_NOTES_CHARACTERS) return false
  }
  return true
}

/** A note as it is now, or as it was removed (`text` null), with the version that last changed it. */
export interface OwnNoteNow {
  readonly id: string
  readonly title: string
  readonly text: string | null
  readonly version: number
  readonly writtenAt: number
}

/** A bounded current-page read; history is read only when the book asks for it. */
export interface OwnNotesPage {
  readonly profile: string
  readonly current: OwnNotesVersion | null
  /** Every note ever kept, newest state each: the current ones in page order, then removed ones. */
  readonly notes: readonly OwnNoteNow[]
}

/** One note an agent sets: empty `note` removes it. */
export interface OwnNoteWrite extends OwnNotesBaseline {
  readonly title: string
  readonly note: string
  readonly why: string
}

export interface AgentOwnNotesReading {
  readonly profile: string
  readonly version: number
  readonly text: string
  readonly notes: readonly { readonly title: string; readonly text: string }[]
  readonly author: RulesAuthor | null
  readonly reason: string | null
  /** Asked for one note: what each version left it as, newest first. `null` is removed. */
  readonly history?: readonly {
    readonly version: number
    readonly text: string | null
    readonly author: RulesAuthor | null
    readonly reason: string
    readonly writtenAt: number
  }[]
}

export interface OwnNotesReceipt {
  readonly profile: string
  readonly conversation: string
  readonly version: number
  readonly previousVersion: number
  readonly author: RulesAuthor | null
}

export const OWN_NOTES_TEXT_PROBLEM = 'Use at most 4000 characters of plain text.'
export const OWN_NOTES_REASON_PROBLEM = 'Say why the notes should change.'
export const OWN_NOTES_BASELINE_PROBLEM =
  'Read the current notes, provide their exact version, and say why within the size limit.'
export const OWN_NOTES_STALE_PROBLEM = 'The notes changed; read them again before replacing them.'
export const OWN_NOTES_SAVE_PROBLEM =
  'The notes could not be saved. Read them again before retrying.'
export const OWN_NOTES_WRITE_CALLER_PROBLEM =
  "Only an agent's own running conversation can write its notes."
export const OWN_NOTES_READ_CALLER_PROBLEM = 'Use your own running conversation to read notes.'
export const OWN_NOTE_TITLE_PROBLEM = 'Give the note a title.'
export const OWN_NOTES_TOO_LONG_PROBLEM = 'All notes together are over 4000 characters.'
export const OWN_NOTE_MISSING_PROBLEM = 'There is no note with that title to remove.'

/** The host checks the full request before the store repeats the baseline check in its transaction. */
export function ownNoteSaveFits(said: OwnNoteSave): boolean {
  return (
    Number.isSafeInteger(said.expectedVersion) &&
    said.expectedVersion >= 0 &&
    (said.noteId === null || typeof said.noteId === 'string') &&
    typeof said.title === 'string' &&
    said.title.trim() !== '' &&
    ownNotesTextFits(said.title) &&
    (said.text === null || (typeof said.text === 'string' && ownNotesTextFits(said.text))) &&
    typeof said.why === 'string' &&
    said.why.trim() !== '' &&
    ownNotesTextFits(said.why)
  )
}
