import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { agentIdentityRowId } from '../src/shared/identity'
import {
  ownNotePageChanges,
  ownNotesPage,
  splitOwnNotes,
  type OwnNote,
} from '../src/shared/own-note-entries'
import type { OwnNotesReading, OwnNotesVersion } from '../src/shared/own-notes'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const NEW_TABLES = ['identity_own_note_saves', 'identity_own_note_edits']
const person = { who: 'a-person' } as const
const agentOf = (profile: string) => ({ who: 'an-agent', agent: `ses-${profile}` }) as const

/** Made-up notes shaped like real ones, as builds before this one kept them: whole pages. */
const LONG = Array.from(
  { length: 24 },
  (_, line) => `- Step ${String(line + 1)}: check the exact head, then the report, then the wait.`,
).join('\n')
const RESUME = `## Resume pointers
Exact source and evidence for the paused jobs:

\`\`\`sh
# a shell comment, not a heading
## also not a heading
git -C /fictional/worktree status
\`\`\`

${LONG}`
const ROLE = '## Current role\nBuilder for the window. Reports to the project lead.'
const ROLE_EDITED =
  '## Current role\nBuilder and reviewer for the window.\n\n### Scope\nWindow code only.'
const ABOVE = 'Working notes kept between conversations.'
type Page = { text: string; by: 'person' | 'agent'; why: string }
const PAGES: Record<string, Page[]> = {
  ana: [
    { text: `${ABOVE}\n\n${ROLE}`, by: 'agent', why: 'First notes' },
    { text: `${ABOVE}\n\n${ROLE}\n\n${RESUME}`, by: 'agent', why: 'Added “Resume pointers”' },
    { text: `${ABOVE}\n\n${ROLE_EDITED}\n\n${RESUME}`, by: 'person', why: 'Edited “Current role”' },
    {
      text: `${ABOVE}\n\n${ROLE_EDITED}\n\n${RESUME}\n\n## Current role\nAlso owns the look.`,
      by: 'agent',
      why: 'A second section with the same title',
    },
    {
      text: `${ABOVE}\n\n${RESUME}\n\n${ROLE_EDITED}\n\n## Current role\nAlso owns the look.`,
      by: 'person',
      why: 'Moved notes around',
    },
    {
      text: `${ABOVE}\n\n${RESUME}\n\n${ROLE_EDITED}\n\n## Current role\nAlso owns the look.`,
      by: 'agent',
      why: 'Saved without a change',
    },
    {
      text: `${ABOVE}\n\n${RESUME}\n\n${ROLE_EDITED}\n\n## Current role\nAlso owns the look.\n\n# History — preserved\nKept from older notes.\n\n## Ünïcödé ✓ notes  \nCafé, 🪶, naïve.`,
      by: 'agent',
      why: 'Added history and a note with odd characters',
    },
    {
      text: `${ABOVE}\n\n${RESUME}\n\n${ROLE_EDITED}\n\n## Current role\nAlso owns the look.\n\n## Preserved history\nKept from older notes.\n\n## Ünïcödé ✓ notes  \nCafé, 🪶, naïve.`,
      by: 'person',
      why: 'Renamed “History — preserved”',
    },
  ],
  bo: [
    { text: '## Only note\n\n### A sub heading inside\nIts text.', by: 'agent', why: 'First' },
    { text: '', by: 'person', why: 'Cleared the notes' },
    { text: '## Back again\nAfter a clear.', by: 'agent', why: 'Started over' },
  ],
  cy: [{ text: 'Text with no heading at all.\r\nSecond line.', by: 'agent', why: 'Plain text' }],
  di: [],
}

describe('own notes move from whole pages to one row per note, once and losing nothing', () => {
  let folder: string
  let db: AppDatabase
  let store: SessionStore
  let clock: number

  const open = () => {
    db = openDatabase(join(folder, 'app.sqlite'))
    applyMigrations(db, migrations)
    store = createSessionStore(db, () => clock++)
  }
  /** A database as the build before this one left it: without the tables of note rows. */
  const openAsOlderBuild = () => {
    open()
    for (const table of NEW_TABLES) db.exec(`DROP TABLE ${table}`)
  }
  const oldPages = (profile: string): OwnNotesVersion[] =>
    (
      db
        .prepare('SELECT * FROM identity_own_notes WHERE identity_id = ? ORDER BY version DESC')
        .all(agentIdentityRowId(profile)) as {
        version: number
        text: string
        author: string | null
        actor: string
        reason: string
        restored_from_version: number | null
        created_at: number
      }[]
    ).map((row) => ({
      version: row.version,
      text: row.text,
      author: row.author === null ? null : JSON.parse(row.author),
      by: JSON.parse(row.actor),
      reason: row.reason,
      restoredFromVersion: row.restored_from_version,
      writtenAt: row.created_at,
    }))
  const oldTable = () =>
    JSON.stringify(db.prepare('SELECT * FROM identity_own_notes ORDER BY id').all())
  const newRows = (profile?: string) =>
    NEW_TABLES.reduce(
      (sum, table) =>
        sum +
        (
          db
            .prepare(`SELECT count(*) AS n FROM ${table} WHERE @id IS NULL OR identity_id = @id`)
            .get({ id: profile === undefined ? null : agentIdentityRowId(profile) }) as {
            n: number
          }
        ).n,
      0,
    )
  const reading = (profile: string): OwnNotesReading => store.ownNotesOf(profile)!
  /** The notes as the sheet lists them. */
  const keptNotes = (profile: string): OwnNote[] =>
    reading(profile).notes.map(({ title, text }) => ({ title, text }))
  const byVersionAndTitle = <T extends { version: number; title: string }>(entries: T[]) =>
    entries.sort((a, b) => b.version - a.version || a.title.localeCompare(b.title))
  /** Every change to a note, as the pages say it and as History shows it. */
  const pageHistory = (pages: readonly OwnNotesVersion[]) =>
    byVersionAndTitle(
      ownNotePageChanges(pages).map(({ page, title, before, after }) => ({
        version: page.version,
        by: page.by,
        reason: page.reason,
        title,
        before,
        after,
      })),
    )
  const shownHistory = (profile: string) =>
    byVersionAndTitle(
      reading(profile).history.map(({ change, title, before, after }) => ({
        version: change.version,
        by: change.by,
        reason: change.reason,
        title,
        before,
        after,
      })),
    )
  /** Each note in the sheet's list with who changed it last and when, as the pages say it. */
  const pageSheet = (pages: readonly OwnNotesVersion[]) => {
    const changes = ownNotePageChanges(pages)
    return splitOwnNotes(pages[0]?.text ?? '').map((note) => {
      const { page } = changes.find((change) => change.title === note.title)!
      return { ...note, version: page.version, by: page.by, writtenAt: page.writtenAt }
    })
  }
  const shownSheet = (profile: string) =>
    reading(profile).notes.map(({ title, text, change }) => ({
      title,
      text,
      version: change.version,
      by: change.by,
      writtenAt: change.writtenAt,
    }))
  /** Saves one note as the sheet does. */
  const save = (
    profile: string,
    note: { id: string | null; title: string; text: string | null },
    by: { who: 'a-person' } | { who: 'an-agent'; agent: string } = person,
  ) =>
    store.saveOwnNote(
      profile,
      {
        expectedVersion: reading(profile).version,
        noteId: note.id,
        title: note.title,
        text: note.text,
        why: 'A change from the sheet',
      },
      by,
      clock++,
    )
  const idOf = (profile: string, title: string) =>
    reading(profile).notes.find((note) => note.title === title)!.id

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'own-notes-move-'))
    clock = 1_000
    openAsOlderBuild()
    for (const [profile, pages] of Object.entries(PAGES)) {
      store.create({
        id: `ses-${profile}`,
        profileId: profile,
        provider: 'claude',
        cwd: folder,
        approvalMode: 'ask',
      })
      pages.forEach((page, at) =>
        db
          .prepare(
            `INSERT INTO identity_own_notes
              (id, identity_id, version, text, author, actor, reason, restored_from_version, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
          )
          .run(
            `notes:${profile}:${String(at + 1)}`,
            agentIdentityRowId(profile),
            at + 1,
            page.text,
            page.by === 'agent' ? JSON.stringify({ profile, name: profile.toUpperCase() }) : null,
            JSON.stringify(page.by === 'agent' ? agentOf(profile) : person),
            page.why,
            clock++,
          ),
      )
    }
    db.prepare('INSERT INTO identity_own_notes_seen (identity_id, seen_through) VALUES (?, 3)').run(
      agentIdentityRowId('ana'),
    )
    db.close()
  })
  afterEach(() => {
    if (db.open) db.close()
    rmSync(folder, { recursive: true, force: true })
  })

  it('opens an older database, then keeps every title, text, order, version and change', () => {
    open()
    const before = Object.keys(PAGES).map((profile) => ({
      profile,
      pages: oldPages(profile),
      unread: store.ownNotesUnread(profile),
    }))
    const oldRows = oldTable()
    expect(newRows()).toBe(0)

    for (const { profile, pages, unread } of before) {
      const notes = splitOwnNotes(pages[0]?.text ?? '')
      expect(keptNotes(profile)).toEqual(notes)
      expect(shownHistory(profile)).toEqual(pageHistory(pages))
      expect(shownSheet(profile)).toEqual(pageSheet(pages))
      expect(reading(profile).version).toBe(pages[0]?.version ?? 0)
      expect(store.ownNotesUnread(profile)).toEqual(unread)
    }
    expect(keptNotes('ana').map((note) => note.title)).toEqual([
      'Notes',
      'Resume pointers',
      'Current role',
      'Preserved history',
      'Ünïcödé ✓ notes',
    ])
    expect(keptNotes('ana')[1]!.text).toContain('## also not a heading')
    expect(keptNotes('ana')[2]!.text).toContain('Also owns the look.')
    expect(keptNotes('cy')).toEqual([
      { title: 'Notes', text: 'Text with no heading at all.\nSecond line.' },
    ])
    expect(keptNotes('di')).toEqual([])

    // The old pages are untouched, every version has its row, and the move does not repeat.
    const rows = newRows()
    expect(rows).toBeGreaterThan(0)
    expect(newRows('di')).toBe(0)
    expect(oldTable()).toBe(oldRows)
    db.close()
    open()
    expect(keptNotes('ana')).toHaveLength(5)
    expect(newRows()).toBe(rows)
  })

  it('keeps a note exactly as written and its history across a rename from the sheet', () => {
    open()
    const exact = '# A heading kept\r\nText with trailing spaces.  \n\n```sh\nopen fence'
    expect(save('bo', { id: null, title: 'Exact', text: exact })).toMatchObject({ version: 4 })
    const id = idOf('bo', 'Exact')
    expect(reading('bo').notes.find((note) => note.id === id)!.text).toBe(exact)
    // Only the page kept for older builds is tidied, so that the note stays one section.
    expect(splitOwnNotes(oldPages('bo')[0]!.text).map((note) => note.title)).toEqual([
      'Back again',
      'Exact',
    ])

    expect(save('bo', { id, title: 'Renamed', text: exact })).toMatchObject({ version: 5 })
    expect(save('bo', { id, title: 'Renamed', text: 'Edited.' })).toMatchObject({ version: 6 })
    const history = reading('bo').history.filter((entry) => entry.id === id)
    expect(history.map(({ title, before, after }) => ({ title, before, after }))).toEqual([
      { title: 'Renamed', before: exact, after: 'Edited.' },
      { title: 'Renamed', before: exact, after: exact },
      { title: 'Exact', before: null, after: exact },
    ])
    expect(keptNotes('bo').map((note) => note.title)).toEqual(['Back again', 'Renamed'])
  })

  it('undoes, restores and saves after the move as the sheet does', () => {
    open()
    const pages = oldPages('ana')
    // Undo the older build's rename: the note is back under its old title, in its old place.
    const undone = store.undoOwnNotes('ana', { expectedVersion: 8 }, person, clock++)!
    expect(undone).toMatchObject({ version: 9, restoredFromVersion: 7 })
    expect(keptNotes('ana')).toEqual(splitOwnNotes(pages[1]!.text))

    const removed = reading('ana').history.find(
      (entry) => entry.title === 'Preserved history' && entry.after === null,
    )!
    expect(
      save('ana', { id: removed.id, title: removed.title, text: removed.before }),
    ).toMatchObject({ version: 10 })
    expect(keptNotes('ana').at(-1)).toEqual({
      title: 'Preserved history',
      text: 'Kept from older notes.',
    })

    const role = idOf('ana', 'Current role')
    expect(
      save('ana', { id: role, title: 'Current role', text: 'Owns the window.' }, agentOf('ana')),
    ).toMatchObject({ version: 11 })
    const rows = db
      .prepare(
        'SELECT note_id, title, text FROM identity_own_note_edits WHERE identity_id = ? AND version = 11',
      )
      .all(agentIdentityRowId('ana'))
    expect(rows).toEqual([{ note_id: role, title: 'Current role', text: 'Owns the window.' }])
    expect(store.ownNotesUnread('ana')).toMatchObject({ unread: true, newestAgentVersion: 11 })
  })

  it('keeps whole pages for an older build, and takes in what an older build saved', () => {
    open()
    expect(save('bo', { id: null, title: 'Plan', text: 'Ship on Monday.' })).toMatchObject({
      version: 4,
    })
    // An older build reads the newest whole page, kept with the same version.
    expect(oldPages('bo')[0]).toMatchObject({ version: 4, reason: 'A change from the sheet' })
    expect(splitOwnNotes(oldPages('bo')[0]!.text)).toEqual(keptNotes('bo'))
    const before = { notes: keptNotes('bo'), history: shownHistory('bo') }

    // That older build edits one note on that page and saves the whole page as version 5.
    const olderSave = (version: number, text: string, why: string) =>
      db
        .prepare(
          `INSERT INTO identity_own_notes
            (id, identity_id, version, text, author, actor, reason, restored_from_version, created_at)
            VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, ?)`,
        )
        .run(
          `notes:bo:${String(version)}`,
          agentIdentityRowId('bo'),
          version,
          text,
          JSON.stringify(person),
          why,
          clock++,
        )
    olderSave(
      5,
      ownNotesPage([
        { title: 'Back again', text: 'Edited by an older build.' },
        { title: 'Plan', text: 'Ship on Monday.' },
      ]),
      'Edited “Back again”',
    )
    expect(keptNotes('bo')).toEqual([
      { title: 'Back again', text: 'Edited by an older build.' },
      { title: 'Plan', text: 'Ship on Monday.' },
    ])
    expect(shownHistory('bo').slice(1)).toEqual(before.history)
    expect(shownHistory('bo')[0]).toMatchObject({
      version: 5,
      title: 'Back again',
      before: 'After a clear.',
      after: 'Edited by an older build.',
    })
    expect(store.currentOwnNotesOf('bo')!.notes.map((note) => note.version)).toEqual([5, 4, 2])

    // An older build that only moves the notes: nothing changes for a turn, and Undo moves them back.
    olderSave(
      6,
      ownNotesPage([
        { title: 'Plan', text: 'Ship on Monday.' },
        { title: 'Back again', text: 'Edited by an older build.' },
      ]),
      'Moved notes',
    )
    expect(keptNotes('bo').map((note) => note.title)).toEqual(['Plan', 'Back again'])
    expect(store.currentOwnNotesOf('bo')!.notes.map((note) => note.version)).toEqual([4, 5, 2])
    expect(store.undoOwnNotes('bo', { expectedVersion: 6 }, person, clock++)).toMatchObject({
      version: 7,
    })
    expect(keptNotes('bo').map((note) => note.title)).toEqual(['Back again', 'Plan'])
    expect(before.notes.map((note) => note.title)).toEqual(['Back again', 'Plan'])
  })

  it('keeps a profile on its old pages when the move fails, and tries again on a save', () => {
    open()
    const pages = oldPages('ana')
    const oldRows = oldTable()
    db.exec(`CREATE TRIGGER refuse_move BEFORE INSERT ON identity_own_note_saves
      BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(keptNotes('ana')).toEqual(splitOwnNotes(pages[0]!.text))
      expect(shownHistory('ana')).toEqual(pageHistory(pages))
      // Read from the pages, a note keeps the same id from one read to the next.
      const ids = () => reading('ana').notes.map((note) => note.id)
      expect(ids()).toEqual(ids())
      expect(
        store
          .currentOwnNotesOf('ana')!
          .notes.map((note) => note.id)
          .slice(0, 5),
      ).toEqual(ids())
      expect(store.currentOwnNotesOf('ana')!.current).toEqual({
        ...pages[0],
        text: store.currentOwnNotesOf('ana')!.current!.text,
      })
      expect(splitOwnNotes(store.currentOwnNotesOf('ana')!.current!.text)).toEqual(
        splitOwnNotes(pages[0]!.text),
      )
      expect(save('ana', { id: null, title: 'New', text: 'Text' })).toBeNull()
      expect(warn).toHaveBeenCalledOnce()
      expect(newRows()).toBe(0)
      expect(oldTable()).toBe(oldRows)
    } finally {
      warn.mockRestore()
    }

    db.exec('DROP TRIGGER refuse_move')
    // Reads keep to the pages until a save tries again.
    expect(newRows('ana')).toBe(0)
    expect(save('ana', { id: null, title: 'New', text: 'Text' })).toMatchObject({ version: 9 })
    expect(keptNotes('ana').at(-1)).toEqual({ title: 'New', text: 'Text' })
    expect(oldPages('ana').slice(1)).toEqual(pages)
  })

  it('reads saved notes with their ids, and a newer page, when taking that page in fails', () => {
    open()
    expect(save('bo', { id: null, title: 'Plan', text: 'Ship on Monday.' })).toMatchObject({
      version: 4,
    })
    const ids = reading('bo').notes.map((note) => note.id)
    db.prepare(
      `INSERT INTO identity_own_notes
        (id, identity_id, version, text, author, actor, reason, restored_from_version, created_at)
        VALUES ('notes:bo:5', ?, 5, ?, NULL, ?, 'Edited “Back again”', NULL, ?)`,
    ).run(
      agentIdentityRowId('bo'),
      ownNotesPage([
        { title: 'Back again', text: 'Edited by an older build.' },
        { title: 'Plan', text: 'Ship on Monday.' },
      ]),
      JSON.stringify(person),
      clock++,
    )
    db.exec(`CREATE TRIGGER refuse_take_in BEFORE INSERT ON identity_own_note_saves
      BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(keptNotes('bo')).toEqual([
        { title: 'Back again', text: 'Edited by an older build.' },
        { title: 'Plan', text: 'Ship on Monday.' },
      ])
      expect(reading('bo').notes.map((note) => note.id)).toEqual(ids)
      expect(reading('bo').version).toBe(5)
    } finally {
      warn.mockRestore()
    }
  })

  it('keeps the newest state of every note, a removed one too', () => {
    open()
    const now = store.currentOwnNotesOf('bo')!
    expect(now.notes).toEqual([
      {
        id: expect.any(String),
        title: 'Back again',
        text: 'After a clear.',
        version: 3,
        writtenAt: expect.any(Number),
      },
      {
        id: expect.any(String),
        title: 'Only note',
        text: null,
        version: 2,
        writtenAt: expect.any(Number),
      },
    ])
  })
})
