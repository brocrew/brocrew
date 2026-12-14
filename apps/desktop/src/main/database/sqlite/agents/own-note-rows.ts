import {
  ownNotePageChanges,
  ownNotesPage,
  splitOwnNotes,
  type OwnNote,
} from '../../../../shared/own-note-entries'
import type {
  KeptOwnNote,
  OwnNoteHistoryEntry,
  OwnNoteNow,
  OwnNotesChange,
  OwnNotesReading,
  OwnNotesVersion,
} from '../../../../shared/own-notes'

/** One version of a profile's notes: who made it, and every note's id in order after it. */
interface NotesVersionRecord {
  readonly change: OwnNotesChange
  readonly order: readonly string[]
}

/** What one version did to one note: its title and text after it, `text` null when removed. */
export interface NoteRecord {
  readonly version: number
  readonly id: string
  readonly title: string
  readonly text: string | null
}

/** A profile's notes as kept: its versions and its note changes, both oldest first. */
export interface KeptNotes {
  readonly versions: readonly NotesVersionRecord[]
  readonly notes: readonly NoteRecord[]
}

export const NO_NOTES: KeptNotes = { versions: [], notes: [] }

const newestById = (notes: readonly NoteRecord[]) => new Map(notes.map((note) => [note.id, note]))

/** The notes as they are now, in order. */
export function currentNotes(kept: KeptNotes): (OwnNote & { readonly id: string })[] {
  const newest = newestById(kept.notes)
  return (kept.versions.at(-1)?.order ?? []).map((id) => {
    const note = newest.get(id)!
    return { id, title: note.title, text: note.text! }
  })
}

/** The notes joined into one page, for a launch and for older builds. */
export const notesPage = (kept: KeptNotes): string => ownNotesPage(currentNotes(kept))

/** Each note's newest state: the current ones in order, then removed ones, newest first. */
export function notesNow(kept: KeptNotes): OwnNoteNow[] {
  const writtenAt = new Map(kept.versions.map(({ change }) => [change.version, change.writtenAt]))
  const newest = newestById(kept.notes)
  const order = kept.versions.at(-1)?.order ?? []
  const shown = new Set(order)
  const now = (note: NoteRecord): OwnNoteNow => ({
    id: note.id,
    title: note.title,
    text: note.text,
    version: note.version,
    writtenAt: writtenAt.get(note.version)!,
  })
  return [
    ...order.map((id) => now(newest.get(id)!)),
    ...[...newest.values()]
      .filter((note) => !shown.has(note.id))
      .sort((a, b) => b.version - a.version)
      .map(now),
  ]
}

/** The notes and their history, as the agent sheet shows them. */
export function readingOf(kept: KeptNotes): Omit<OwnNotesReading, 'profile'> {
  const changes = new Map(kept.versions.map(({ change }) => [change.version, change]))
  const before = new Map<string, string | null>()
  const history: OwnNoteHistoryEntry[] = kept.notes.map((note) => {
    const entry = {
      change: changes.get(note.version)!,
      id: note.id,
      title: note.title,
      before: before.get(note.id) ?? null,
      after: note.text,
    }
    before.set(note.id, note.text)
    return entry
  })
  const newest = newestById(kept.notes)
  const notes: KeptOwnNote[] = currentNotes(kept).map((note) => ({
    ...note,
    change: changes.get(newest.get(note.id)!.version)!,
  }))
  return { version: kept.versions.at(-1)?.change.version ?? 0, notes, history: history.reverse() }
}

/** The title a note's heading reads back as from a page. */
const pageTitle = (note: OwnNote): string =>
  splitOwnNotes(ownNotesPage([note]))[0]?.title ?? note.title

/**
 * Whole pages (oldest first) taken in after `kept`, whose page is `base`: what each page changed
 * against the page before it, as note changes. A title a page adds is a new note, whose id
 * `newId` makes from the version that added it and its title.
 */
export function replayPages(
  kept: KeptNotes,
  base: string,
  pages: readonly OwnNotesVersion[],
  newId: (version: number, title: string) => string,
): KeptNotes {
  const ids = new Map(currentNotes(kept).map((note) => [pageTitle(note), note.id]))
  const changed = ownNotePageChanges([...pages].reverse().concat({ ...pages[0]!, text: base }))
  const versions: NotesVersionRecord[] = []
  const notes: NoteRecord[] = []
  for (const page of pages) {
    for (const { title, before, after } of changed.filter((one) => one.page === page)) {
      const id = (before === null ? undefined : ids.get(title)) ?? newId(page.version, title)
      if (after === null) ids.delete(title)
      else ids.set(title, id)
      notes.push({ version: page.version, id, title, text: after })
    }
    const { text, ...change } = page
    versions.push({ change, order: splitOwnNotes(text).map((note) => ids.get(note.title)!) })
  }
  return { versions, notes }
}

/** Two keepings, one after the other. */
export const keptThen = (first: KeptNotes, then: KeptNotes): KeptNotes => ({
  versions: [...first.versions, ...then.versions],
  notes: [...first.notes, ...then.notes],
})
