import { createHash, randomUUID } from 'node:crypto'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { AppDatabase } from '../../../db/connection'
import {
  agentIdentityRowId,
  ownNoteChangeRowId,
  ownNotesRowId,
  ownNotesVersionRowId,
} from '../../../../shared/identity'
import { agentName, foldProfileName } from '../../../../shared/runtime-ipc'
import type { RulesAuthor } from '../../../../shared/own-instructions'
import {
  ownNoteSaveFits,
  type OwnNoteSave,
  type OwnNotesBaseline,
  type OwnNotesChange,
  type OwnNotesPage,
  type OwnNotesReading,
  type OwnNotesUnread,
  type OwnNotesVersion,
} from '../../../../shared/own-notes'
import type { ActedBy } from '../../../../shared/who-did-it'
import type { OwnNotesSeenMark } from '../../agents'
import {
  currentNotes,
  keptThen,
  notesNow,
  notesPage,
  readingOf,
  replayPages,
  NO_NOTES,
  type KeptNotes,
  type NoteRecord,
} from './own-note-rows'

export interface OwnNotesStore {
  currentOwnNotesOf(profile: string): OwnNotesPage | null
  ownNotesOf(profile: string): OwnNotesReading | null
  saveOwnNote(profile: string, said: OwnNoteSave, by: ActedBy, at: number): OwnNotesVersion | null
  undoOwnNotes(
    profile: string,
    baseline: OwnNotesBaseline,
    by: ActedBy,
    at: number,
  ): OwnNotesVersion | null
  ownNotesUnread(profile: string): OwnNotesUnread
  markOwnNotesSeen(profile: string, throughVersion: number, by: ActedBy): OwnNotesSeenMark
}

type Identity = { id: string; slug: string; displayName: string | null }
type ChangeRow = {
  version: number
  author: string | null
  actor: string
  reason: string
  restored_from_version: number | null
  created_at: number
}
type PageRow = ChangeRow & { text: string }
type VersionRow = ChangeRow & { note_order: string }
type NoteRow = { version: number; note_id: string; title: string; text: string | null }

const changeOf = (row: ChangeRow): OwnNotesChange => ({
  version: row.version,
  author: row.author === null ? null : (JSON.parse(row.author) as RulesAuthor),
  by: JSON.parse(row.actor) as ActedBy,
  reason: row.reason,
  restoredFromVersion: row.restored_from_version,
  writtenAt: row.created_at,
})
const fromPage = (row: PageRow): OwnNotesVersion => ({ ...changeOf(row), text: row.text })

/**
 * A profile-wide set of notes, independent of provider, conversation lifetime and standing-rule
 * history, kept note by note with every version. Older builds open the same workspace and know
 * only whole pages, so each version is also kept as a whole page, and pages newer than the note
 * rows (the first use, or an older build's saves) are taken in before a read or a write. If that
 * fails, nothing changes: the notes are read from the pages, and saving waits for a later try.
 */
export function createOwnNotesStore(db: AppDatabase): OwnNotesStore {
  // Lazy statements keep the ordinary session reader independent of this optional book reading.
  let statements: ReturnType<typeof prepare> | undefined
  const prepare = () => ({
    identity: db.prepare(
      'SELECT id, slug, display_name AS displayName FROM agent_identity WHERE id = ?',
    ),
    writer: db.prepare(`SELECT i.id, i.slug, i.display_name AS displayName
      FROM provider_session s JOIN agent_identity i ON i.id = s.agent_identity_id WHERE s.id = ?`),
    pages: db.prepare(
      'SELECT * FROM identity_own_notes WHERE identity_id = ? AND version > ? ORDER BY version',
    ),
    page: db.prepare('SELECT text FROM identity_own_notes WHERE identity_id = ? AND version = ?'),
    versions: db.prepare(
      'SELECT * FROM identity_own_note_saves WHERE identity_id = ? ORDER BY version',
    ),
    notes: db.prepare(
      'SELECT * FROM identity_own_note_edits WHERE identity_id = ? ORDER BY version',
    ),
    newest: db.prepare(`SELECT max(
        coalesce((SELECT max(version) FROM identity_own_notes WHERE identity_id = @id), 0),
        coalesce((SELECT max(version) FROM identity_own_note_saves WHERE identity_id = @id), 0)
      ) AS version`),
    newestAgent: db.prepare(`SELECT max(
        coalesce((SELECT max(version) FROM identity_own_notes
          WHERE identity_id = @id AND json_extract(actor, '$.who') = 'an-agent'), 0),
        coalesce((SELECT max(version) FROM identity_own_note_saves
          WHERE identity_id = @id AND json_extract(actor, '$.who') = 'an-agent'), 0)
      ) AS version`),
    insertVersion: db.prepare(`INSERT INTO identity_own_note_saves
      (id, identity_id, version, note_order, author, actor, reason, restored_from_version, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    insertNote: db.prepare(`INSERT INTO identity_own_note_edits
      (id, identity_id, version, note_id, title, text) VALUES (?, ?, ?, ?, ?, ?)`),
    insertPage: db.prepare(`INSERT INTO identity_own_notes
      (id, identity_id, version, text, author, actor, reason, restored_from_version, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    seen: db.prepare('SELECT seen_through FROM identity_own_notes_seen WHERE identity_id = ?'),
    markSeen:
      db.prepare(`INSERT INTO identity_own_notes_seen (identity_id, seen_through) VALUES (?, ?)
      ON CONFLICT(identity_id) DO UPDATE SET seen_through = max(seen_through, excluded.seen_through)`),
  })
  const sql = () => (statements ??= prepare())
  const identity = (profile: string) =>
    sql().identity.get(agentIdentityRowId(profile)) as Identity | undefined
  const newestVersion = (id: string): number =>
    (sql().newest.get({ id }) as { version: number }).version
  const seenThroughOf = (id: string): number =>
    (sql().seen.get(id) as { seen_through: number } | undefined)?.seen_through ?? 0
  const baselineMatches = (id: string, baseline: OwnNotesBaseline) =>
    Number.isSafeInteger(baseline.expectedVersion) &&
    baseline.expectedVersion >= 0 &&
    baseline.expectedVersion === newestVersion(id)
  /** The same id every time for a note a page added, so reads before a take-in agree. */
  const pageNoteId = (target: Identity) => (version: number, title: string) =>
    createHash('sha256')
      .update(JSON.stringify([target.slug, version, title]))
      .digest('hex')
      .slice(0, 32)
  const pagesAfter = (id: string, version: number) =>
    (sql().pages.all(id, version) as PageRow[]).map(fromPage)
  const keptOf = (id: string): KeptNotes => ({
    versions: (sql().versions.all(id) as VersionRow[]).map((row) => ({
      change: changeOf(row),
      order: JSON.parse(row.note_order) as string[],
    })),
    notes: (sql().notes.all(id) as NoteRow[]).map((row) => ({
      version: row.version,
      id: row.note_id,
      title: row.title,
      text: row.text,
    })),
  })

  /**
   * The one place that writes notes: each added version with its note changes after `before`,
   * and, for a version saved here, its whole page for older builds.
   */
  const write = (target: Identity, before: KeptNotes, added: KeptNotes, withPages: boolean) => {
    let now = before
    for (const version of added.versions) {
      const { change } = version
      const notes = added.notes.filter((note) => note.version === change.version)
      now = keptThen(now, { versions: [version], notes })
      const made = [
        change.author === null ? null : JSON.stringify(change.author),
        JSON.stringify(change.by),
        change.reason,
        change.restoredFromVersion,
        change.writtenAt,
      ] as const
      sql().insertVersion.run(
        ownNotesVersionRowId(target.slug, change.version),
        target.id,
        change.version,
        JSON.stringify(version.order),
        ...made,
      )
      for (const note of notes)
        sql().insertNote.run(
          ownNoteChangeRowId(target.slug, change.version, note.id),
          target.id,
          change.version,
          note.id,
          note.title,
          note.text,
        )
      if (withPages)
        sql().insertPage.run(
          ownNotesRowId(target.slug, change.version),
          target.id,
          change.version,
          notesPage(now),
          ...made,
        )
    }
    return now
  }

  /** Whole pages newer than `kept`, as note changes after it. */
  const behind = (target: Identity, kept: KeptNotes): KeptNotes => {
    const through = kept.versions.at(-1)?.change.version ?? 0
    const pages = pagesAfter(target.id, through)
    if (pages.length === 0) return NO_NOTES
    const base = sql().page.get(target.id, through) as { text: string } | undefined
    return replayPages(kept, base?.text ?? notesPage(kept), pages, pageNoteId(target))
  }
  // A profile whose pages could not be taken in is tried again by its next save, not every read.
  const stuck = new Set<string>()
  /** The notes with every newer page taken in, or null when that failed and changed nothing. */
  const caughtUp = (target: Identity, saving: boolean): KeptNotes | null => {
    if (stuck.has(target.id) && !saving) return null
    const kept = keptOf(target.id)
    if (behind(target, kept).versions.length === 0) return kept
    try {
      const now = db
        .transaction(() => {
          const kept = keptOf(target.id)
          return write(target, kept, behind(target, kept), false)
        })
        .immediate()
      stuck.delete(target.id)
      return now
    } catch (error) {
      if (!stuck.has(target.id))
        console.warn(`own notes of ${target.slug} stay on their pages: ${errorMessage(error)}`)
      stuck.add(target.id)
      return null
    }
  }
  /** The notes for reading: kept, with newer pages taken in, in memory when that failed. */
  const readable = (target: Identity): KeptNotes => {
    const caught = caughtUp(target, false)
    if (caught !== null) return caught
    const kept = keptOf(target.id)
    return keptThen(kept, behind(target, kept))
  }

  const atomic = <T>(run: () => T): T | null => {
    try {
      return db.transaction(run).immediate()
    } catch (error) {
      // A concurrent version or the database's own invariant rejected this write. No success receipt.
      if (
        error !== null &&
        typeof error === 'object' &&
        'code' in error &&
        typeof error.code === 'string' &&
        error.code.startsWith('SQLITE_CONSTRAINT')
      )
        return null
      throw error
    }
  }
  /** Saves the next version: `notes` changed and every note's id in `order` after it. */
  const append = (
    target: Identity,
    kept: KeptNotes,
    change: Omit<OwnNotesChange, 'version' | 'author'>,
    order: readonly string[],
    notes: readonly Omit<NoteRecord, 'version'>[],
  ): OwnNotesVersion | null => {
    let author: RulesAuthor | null = null
    if (change.by.who === 'an-agent') {
      if (typeof change.by.agent !== 'string') return null
      const writer = sql().writer.get(change.by.agent) as Identity | undefined
      if (writer) author = { profile: writer.slug, name: agentName(writer.slug, [writer]) }
    }
    const version = newestVersion(target.id) + 1
    const made = { ...change, version, author }
    const now = write(
      target,
      kept,
      { versions: [{ change: made, order }], notes: notes.map((note) => ({ ...note, version })) },
      true,
    )
    // The person's own edit/Undo is seen; it does not acknowledge a later agent version.
    if (change.by.who === 'a-person') sql().markSeen.run(target.id, version)
    return { ...made, text: notesPage(now) }
  }

  return {
    currentOwnNotesOf(profile) {
      const known = identity(profile)
      if (!known) return null
      const kept = readable(known)
      const newest = kept.versions.at(-1)?.change
      return {
        profile: known.slug,
        current: newest === undefined ? null : { ...newest, text: notesPage(kept) },
        notes: notesNow(kept),
      }
    },
    ownNotesOf(profile) {
      const known = identity(profile)
      return known ? { profile: known.slug, ...readingOf(readable(known)) } : null
    },
    saveOwnNote(profile, said, by, at) {
      return atomic(() => {
        const target = identity(profile)
        if (!target || !ownNoteSaveFits(said) || !Number.isSafeInteger(at) || at < 0) return null
        const kept = caughtUp(target, true)
        if (kept === null || !baselineMatches(target.id, said)) return null
        const notes = currentNotes(kept)
        const id = said.noteId ?? randomUUID()
        const shown = notes.some((note) => note.id === id)
        if (said.noteId !== null && !kept.notes.some((note) => note.id === id)) return null
        if (said.text === null && !shown) return null
        const same = notes.find((note) => note.id === id)
        if (same?.title === said.title && same.text === said.text)
          return { ...kept.versions.at(-1)!.change, text: notesPage(kept) }
        const order = notes.map((note) => note.id).filter((one) => one !== id || said.text !== null)
        if (said.text !== null && !shown) order.push(id)
        return append(
          target,
          kept,
          { by, reason: said.why, restoredFromVersion: null, writtenAt: at },
          order,
          [{ id, title: said.title, text: said.text }],
        )
      })
    },
    undoOwnNotes(profile, baseline, by, at) {
      return atomic(() => {
        const target = identity(profile)
        const kept = target ? caughtUp(target, true) : null
        if (!target || kept === null || !baselineMatches(target.id, baseline)) return null
        const undone = baseline.expectedVersion
        if (undone === 0 || kept.versions.at(-1)?.change.version !== undone) return null
        const earlier = new Map(
          kept.notes.filter((note) => note.version < undone).map((note) => [note.id, note]),
        )
        // A version that changed only the order, such as an older build's, undoes to that order.
        const notes = kept.notes
          .filter((note) => note.version === undone)
          .map((note) => {
            const before = earlier.get(note.id)
            return { id: note.id, title: before?.title ?? note.title, text: before?.text ?? null }
          })
        return append(
          target,
          kept,
          { by, reason: 'Undo latest change', restoredFromVersion: undone - 1, writtenAt: at },
          kept.versions.at(-2)?.order ?? [],
          notes,
        )
      })
    },
    ownNotesUnread(profile) {
      const id = agentIdentityRowId(foldProfileName(profile))
      const seenThrough = seenThroughOf(id)
      const newestAgentVersion = (sql().newestAgent.get({ id }) as { version: number }).version
      return { seenThrough, newestAgentVersion, unread: newestAgentVersion > seenThrough }
    },
    markOwnNotesSeen(profile, throughVersion) {
      return (
        atomic<OwnNotesSeenMark>(() => {
          if (!Number.isSafeInteger(throughVersion) || throughVersion < 0)
            return { accepted: false }
          const target = identity(profile)
          if (!target || throughVersion > newestVersion(target.id)) return { accepted: false }
          const before = seenThroughOf(target.id)
          sql().markSeen.run(target.id, throughVersion)
          return { accepted: true, advanced: throughVersion > before }
        }) ?? { accepted: false }
      )
    },
  }
}
