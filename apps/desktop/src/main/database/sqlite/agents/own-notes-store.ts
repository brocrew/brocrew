import { errorMessage } from '@brobot2/runtime/wire-values'
import type { AppDatabase } from '../../../db/connection'
import { agentIdentityRowId, ownNoteRowId, ownNotesRowId } from '../../../../shared/identity'
import { agentName, foldProfileName } from '../../../../shared/runtime-ipc'
import type { RulesAuthor } from '../../../../shared/own-instructions'
import {
  ownNotesTextFits,
  type OwnNotesBaseline,
  type OwnNotesPage,
  type OwnNotesReading,
  type OwnNotesUnread,
  type OwnNotesVersion,
  type OwnNotesWrite,
} from '../../../../shared/own-notes'
import type { ActedBy } from '../../../../shared/who-did-it'
import type { OwnNotesSeenMark } from '../../agents'
import {
  notesNow,
  pagesFromRows,
  rowsForPage,
  rowsFromPages,
  stateAfter,
  type OwnNoteRow,
  type OwnNotesChange,
} from './own-note-rows'

export interface OwnNotesStore {
  currentOwnNotesOf(profile: string): OwnNotesPage | null
  ownNotesOf(profile: string): OwnNotesReading | null
  writeOwnNotes(
    profile: string,
    said: OwnNotesWrite,
    by: ActedBy,
    at: number,
  ): OwnNotesVersion | null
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
type NoteRow = ChangeRow & { title: string; text: string | null; titles: string }

const changeOf = (row: ChangeRow): OwnNotesChange => ({
  version: row.version,
  author: row.author === null ? null : (JSON.parse(row.author) as RulesAuthor),
  by: JSON.parse(row.actor) as ActedBy,
  reason: row.reason,
  restoredFromVersion: row.restored_from_version,
  writtenAt: row.created_at,
})
const fromPage = (row: PageRow): OwnNotesVersion => ({ ...changeOf(row), text: row.text })
const fromNote = (row: NoteRow): OwnNoteRow => ({
  title: row.title,
  text: row.text,
  titles: JSON.parse(row.titles) as string[],
  change: changeOf(row),
})

/**
 * A profile-wide set of notes, independent of provider, conversation lifetime and standing-rule
 * history. Each change of one note is its own row, and readers get whole pages built from them.
 * Older builds open the same workspace and know only whole pages, so every version is also kept
 * as a whole page, and pages newer than the rows (the first use, or an older build's saves) are
 * replayed as changes before reading or writing. A replay that fails changes nothing: the notes
 * are read from the pages, and saving waits for a later replay.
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
    pages: db.prepare('SELECT * FROM identity_own_notes WHERE identity_id = ? ORDER BY version'),
    page: db.prepare('SELECT * FROM identity_own_notes WHERE identity_id = ? AND version = ?'),
    pagesAfter: db.prepare(
      'SELECT * FROM identity_own_notes WHERE identity_id = ? AND version > ? ORDER BY version',
    ),
    insertPage: db.prepare(`INSERT INTO identity_own_notes
      (id, identity_id, version, text, author, actor, reason, restored_from_version, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    rowsThrough: db.prepare(
      'SELECT coalesce(max(version), 0) AS version FROM identity_own_note_versions WHERE identity_id = ?',
    ),
    notes: db.prepare(
      'SELECT * FROM identity_own_note_versions WHERE identity_id = ? ORDER BY version',
    ),
    newestNotes: db.prepare(`SELECT n.* FROM identity_own_note_versions n
      WHERE n.identity_id = ? AND n.version = (SELECT max(m.version)
        FROM identity_own_note_versions m WHERE m.identity_id = n.identity_id AND m.title = n.title)
      ORDER BY n.version`),
    notesAt: db.prepare(
      'SELECT * FROM identity_own_note_versions WHERE identity_id = ? AND version = ?',
    ),
    noteBefore: db.prepare(`SELECT text FROM identity_own_note_versions
      WHERE identity_id = ? AND title = ? AND version < ? ORDER BY version DESC LIMIT 1`),
    titlesBefore: db.prepare(`SELECT titles FROM identity_own_note_versions
      WHERE identity_id = ? AND version < ? ORDER BY version DESC LIMIT 1`),
    // An old page can be newer than every note row: a save that changed no note.
    newest: db.prepare(`SELECT max(
        coalesce((SELECT max(version) FROM identity_own_notes WHERE identity_id = @id), 0),
        coalesce((SELECT max(version) FROM identity_own_note_versions WHERE identity_id = @id), 0)
      ) AS version`),
    newestAgent: db.prepare(`SELECT max(
        coalesce((SELECT max(version) FROM identity_own_notes
          WHERE identity_id = @id AND json_extract(actor, '$.who') = 'an-agent'), 0),
        coalesce((SELECT max(version) FROM identity_own_note_versions
          WHERE identity_id = @id AND json_extract(actor, '$.who') = 'an-agent'), 0)
      ) AS version`),
    insert: db.prepare(`INSERT INTO identity_own_note_versions
      (id, identity_id, version, title, text, titles, author, actor, reason, restored_from_version,
        created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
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
  const oldPages = (id: string) => (sql().pages.all(id) as PageRow[]).map(fromPage)
  const newestNotes = (id: string) => (sql().newestNotes.all(id) as NoteRow[]).map(fromNote)
  const insert = (target: Identity, row: OwnNoteRow) => {
    const { change } = row
    sql().insert.run(
      ownNoteRowId(target.slug, change.version, row.title),
      target.id,
      change.version,
      row.title,
      row.text,
      JSON.stringify(row.titles),
      change.author === null ? null : JSON.stringify(change.author),
      JSON.stringify(change.by),
      change.reason,
      change.restoredFromVersion,
      change.writtenAt,
    )
  }

  /** The rows that bring the notes up to the pages newer than them. */
  const behind = (target: Identity): OwnNoteRow[] => {
    const through = (sql().rowsThrough.get(target.id) as { version: number }).version
    const pages = (sql().pagesAfter.all(target.id, through) as PageRow[]).map(fromPage)
    return pages.length === 0 ? [] : rowsFromPages(pages, stateAfter(newestNotes(target.id)))
  }
  /** Replays pages newer than the rows. False when that failed and changed nothing. */
  const caughtUp = (target: Identity): boolean => {
    if (behind(target).length === 0) return true
    try {
      db.transaction(() => {
        for (const row of behind(target)) insert(target, row)
      }).immediate()
      return true
    } catch (error) {
      console.warn(`own notes of ${target.slug} stay on their pages: ${errorMessage(error)}`)
      return false
    }
  }
  /** The newest version's maker, also when that version is an old save that changed no note. */
  const newestChange = (id: string, rows: readonly OwnNoteRow[]): OwnNotesChange | null => {
    const version = newestVersion(id)
    if (version === 0) return null
    const newest = rows.at(-1)?.change
    if (newest?.version === version) return newest
    return changeOf(sql().page.get(id, version) as PageRow)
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
  /** Writes the next version's rows, made by `rowsFor`; a change of no note writes nothing. */
  const append = (
    target: Identity,
    why: string,
    by: ActedBy,
    at: number,
    restoredFromVersion: number | null,
    rowsFor: (change: OwnNotesChange) => OwnNoteRow[],
  ): OwnNotesVersion | null => {
    let author: RulesAuthor | null = null
    if (by.who === 'an-agent') {
      if (typeof by.agent !== 'string') return null
      const writer = sql().writer.get(by.agent) as Identity | undefined
      if (writer) author = { profile: writer.slug, name: agentName(writer.slug, [writer]) }
    }
    const newest = newestVersion(target.id)
    const change = {
      version: newest + 1,
      by,
      author,
      reason: why,
      restoredFromVersion,
      writtenAt: at,
    }
    const rows = rowsFor(change)
    for (const row of rows) insert(target, row)
    const { page } = notesNow(newestNotes(target.id))
    if (rows.length === 0) return { ...change, version: newest, text: page }
    sql().insertPage.run(
      ownNotesRowId(target.slug, change.version),
      target.id,
      change.version,
      page,
      author === null ? null : JSON.stringify(author),
      JSON.stringify(by),
      why,
      restoredFromVersion,
      at,
    )
    // The person's own edit/Undo is seen; it does not acknowledge a later agent version.
    if (by.who === 'a-person') sql().markSeen.run(target.id, change.version)
    return { ...change, text: page }
  }

  return {
    currentOwnNotesOf(profile) {
      const known = identity(profile)
      if (!known) return null
      if (!caughtUp(known)) {
        const pages = oldPages(known.id)
        return {
          profile: known.slug,
          current: pages.at(-1) ?? null,
          notes: notesNow(rowsFromPages(pages)).notes,
        }
      }
      const rows = newestNotes(known.id)
      const { page, notes } = notesNow(rows)
      const change = newestChange(known.id, rows)
      return {
        profile: known.slug,
        current: change === null ? null : { ...change, text: page },
        notes,
      }
    },
    ownNotesOf(profile) {
      const known = identity(profile)
      if (!known) return null
      if (!caughtUp(known)) return { profile: known.slug, versions: oldPages(known.id).reverse() }
      const rows = (sql().notes.all(known.id) as NoteRow[]).map(fromNote)
      const versions = pagesFromRows(rows)
      const change = newestChange(known.id, rows)
      if (change !== null && change.version !== versions[0]?.version)
        versions.unshift({ ...change, text: versions[0]?.text ?? '' })
      return { profile: known.slug, versions }
    },
    writeOwnNotes(profile, said, by, at) {
      return atomic(() => {
        const target = identity(profile)
        if (
          !target ||
          typeof said.text !== 'string' ||
          !ownNotesTextFits(said.text) ||
          typeof said.why !== 'string' ||
          said.why.trim() === '' ||
          !ownNotesTextFits(said.why) ||
          !Number.isSafeInteger(at) ||
          at < 0 ||
          !caughtUp(target) ||
          !baselineMatches(target.id, said)
        )
          return null
        const before = stateAfter(newestNotes(target.id))
        return append(target, said.why, by, at, null, (change) =>
          rowsForPage(before, said.text, change),
        )
      })
    },
    undoOwnNotes(profile, baseline, by, at) {
      return atomic(() => {
        const target = identity(profile)
        if (!target || !caughtUp(target) || !baselineMatches(target.id, baseline)) return null
        const undone = baseline.expectedVersion
        const changed = sql().notesAt.all(target.id, undone) as NoteRow[]
        if (changed.length === 0) return null
        const before = sql().titlesBefore.get(target.id, undone) as { titles: string } | undefined
        const titles = JSON.parse(before?.titles ?? '[]') as string[]
        return append(target, 'Undo latest change', by, at, undone - 1, (change) =>
          changed.map(({ title }) => ({
            title,
            text:
              (
                sql().noteBefore.get(target.id, title, undone) as
                  { text: string | null } | undefined
              )?.text ?? null,
            titles,
            change,
          })),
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
