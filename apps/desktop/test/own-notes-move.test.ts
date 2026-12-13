import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { agentIdentityRowId } from '../src/shared/identity'
import {
  datedOwnNotes,
  ownNoteChanges,
  splitOwnNotes,
  withOwnNote,
  type OwnNote,
} from '../src/shared/own-note-entries'
import type { OwnNotesVersion } from '../src/shared/own-notes'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const NEW_TABLE = 'identity_own_note_versions'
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
  /** A database as the build before this one left it: without the table of note rows. */
  const openAsOlderBuild = () => {
    open()
    db.exec(`DROP TABLE ${NEW_TABLE}`)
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
    (
      db
        .prepare(`SELECT count(*) AS n FROM ${NEW_TABLE} WHERE @id IS NULL OR identity_id = @id`)
        .get({ id: profile === undefined ? null : agentIdentityRowId(profile) }) as { n: number }
    ).n
  const shownNotes = (profile: string): OwnNote[] =>
    splitOwnNotes(store.ownNotesOf(profile)!.versions[0]?.text ?? '')
  const keptNotes = (profile: string): OwnNote[] =>
    store
      .currentOwnNotesOf(profile)!
      .notes.flatMap(({ title, text }) => (text === null ? [] : [{ title, text }]))
  const history = (versions: readonly OwnNotesVersion[]) =>
    ownNoteChanges(versions).map(({ version, title, before, after }) => ({
      version: version.version,
      by: version.by,
      reason: version.reason,
      title,
      before,
      after,
    }))

  /** The notes list as the sheet shows it: title, text, and who changed it when. */
  const sheet = (versions: readonly OwnNotesVersion[]) =>
    datedOwnNotes(versions).map(({ title, text, version }) => ({
      title,
      text,
      version: version.version,
      by: version.by,
      writtenAt: version.writtenAt,
    }))
  /** What Restore on each History entry, and Undo of the newest, would leave. */
  const controls = (versions: readonly OwnNotesVersion[]) => ({
    restores: ownNoteChanges(versions).map((change) =>
      splitOwnNotes(
        withOwnNote(versions[0]!.text, change.title, change.after ?? change.before ?? ''),
      ),
    ),
    undo: splitOwnNotes(versions[1]?.text ?? ''),
  })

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
      expect(shownNotes(profile)).toEqual(notes)
      expect(history(store.ownNotesOf(profile)!.versions)).toEqual(history(pages))
      expect(sheet(store.ownNotesOf(profile)!.versions)).toEqual(sheet(pages))
      if (pages.length > 0)
        expect(controls(store.ownNotesOf(profile)!.versions)).toEqual(controls(pages))
      expect(store.currentOwnNotesOf(profile)!.current?.version ?? 0).toBe(pages[0]?.version ?? 0)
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
    expect(store.ownNotesOf('di')).toEqual({ profile: 'di', versions: [] })

    // One row per note change; the old pages are untouched and the move does not repeat.
    const rows = newRows()
    expect(rows).toBeGreaterThan(0)
    expect(newRows('di')).toBe(0)
    expect(oldTable()).toBe(oldRows)
    db.close()
    open()
    expect(keptNotes('ana').map((note) => note.title)).toHaveLength(5)
    expect(newRows()).toBe(rows)
  })

  it('undoes, restores and saves after the move as the sheet does', () => {
    open()
    const pages = oldPages('ana')
    const page = () => store.currentOwnNotesOf('ana')!.current!
    // Undo the rename: the note is back under its old title, in its old place.
    const undone = store.undoOwnNotes('ana', { expectedVersion: 8 }, person, clock++)!
    expect(undone).toMatchObject({ version: 9, restoredFromVersion: 7 })
    expect(shownNotes('ana')).toEqual(splitOwnNotes(pages[1]!.text))

    const removed = ownNoteChanges(store.ownNotesOf('ana')!.versions).find(
      (change) => change.title === 'Preserved history' && change.after === null,
    )!
    const restored = store.writeOwnNotes(
      'ana',
      {
        expectedVersion: 9,
        text: withOwnNote(page().text, removed.title, removed.before),
        why: `Restored “${removed.title}”`,
      },
      person,
      clock++,
    )!
    expect(restored.version).toBe(10)
    expect(shownNotes('ana').at(-1)).toEqual({
      title: 'Preserved history',
      text: 'Kept from older notes.',
    })

    const edited = store.writeOwnNotes(
      'ana',
      {
        expectedVersion: 10,
        text: withOwnNote(page().text, 'Current role', 'Owns the window.'),
        why: 'Edited “Current role”',
      },
      agentOf('ana'),
      clock++,
    )!
    expect(edited.version).toBe(11)
    const rows = db
      .prepare(`SELECT title, text FROM ${NEW_TABLE} WHERE identity_id = ? AND version = 11`)
      .all(agentIdentityRowId('ana'))
    expect(rows).toEqual([{ title: 'Current role', text: 'Owns the window.' }])
    expect(store.ownNotesUnread('ana')).toMatchObject({ unread: true, newestAgentVersion: 11 })
  })

  it('keeps whole pages for an older build, and takes in what an older build saved', () => {
    open()
    const page = () => store.currentOwnNotesOf('bo')!.current!
    const edited = store.writeOwnNotes(
      'bo',
      {
        expectedVersion: 3,
        text: withOwnNote(page().text, 'Plan', 'Ship on Monday.'),
        why: 'Added “Plan”',
      },
      person,
      clock++,
    )!
    expect(edited.version).toBe(4)
    // An older build reads the newest whole page, which this build kept with the same version.
    expect(oldPages('bo')[0]).toEqual(edited)
    expect(splitOwnNotes(oldPages('bo')[0]!.text)).toEqual(keptNotes('bo'))

    // That older build edits one note on that page and saves the whole page as version 5.
    db.prepare(
      `INSERT INTO identity_own_notes
        (id, identity_id, version, text, author, actor, reason, restored_from_version, created_at)
        VALUES ('notes:bo:5', ?, 5, ?, NULL, ?, 'Edited “Back again”', NULL, ?)`,
    ).run(
      agentIdentityRowId('bo'),
      withOwnNote(oldPages('bo')[0]!.text, 'Back again', 'Edited by an older build.'),
      JSON.stringify(person),
      clock++,
    )
    expect(keptNotes('bo')).toEqual([
      { title: 'Back again', text: 'Edited by an older build.' },
      { title: 'Plan', text: 'Ship on Monday.' },
    ])
    expect(store.currentOwnNotesOf('bo')!.notes[0]).toMatchObject({ version: 5 })
    expect(history(store.ownNotesOf('bo')!.versions)).toEqual(history(oldPages('bo')))
    const rows = db
      .prepare(`SELECT title, text FROM ${NEW_TABLE} WHERE identity_id = ? AND version = 5`)
      .all(agentIdentityRowId('bo'))
    expect(rows).toEqual([{ title: 'Back again', text: 'Edited by an older build.' }])
    expect(
      store.writeOwnNotes(
        'bo',
        { expectedVersion: 5, text: withOwnNote(page().text, 'Plan', null), why: 'Removed' },
        person,
        clock++,
      ),
    ).toMatchObject({ version: 6 })
  })

  it('keeps a profile on its old pages when the move fails, and moves it on a later read', () => {
    open()
    const pages = oldPages('ana')
    const oldRows = oldTable()
    db.exec(`CREATE TRIGGER refuse_move BEFORE INSERT ON ${NEW_TABLE}
      BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)

    expect(keptNotes('ana')).toEqual(splitOwnNotes(pages[0]!.text))
    expect(store.ownNotesOf('ana')).toEqual({ profile: 'ana', versions: pages })
    expect(store.currentOwnNotesOf('ana')!.current).toEqual(pages[0])
    expect(
      store.writeOwnNotes(
        'ana',
        { expectedVersion: 8, text: withOwnNote(pages[0]!.text, 'New', 'Text'), why: 'Add' },
        person,
        clock++,
      ),
    ).toBeNull()
    expect(newRows()).toBe(0)
    expect(oldTable()).toBe(oldRows)

    db.exec('DROP TRIGGER refuse_move')
    expect(keptNotes('ana')).toEqual(splitOwnNotes(pages[0]!.text))
    expect(newRows('ana')).toBeGreaterThan(0)
    expect(oldTable()).toBe(oldRows)
  })

  it('keeps the newest state of every note, a removed one too', () => {
    open()
    const now = store.currentOwnNotesOf('bo')!
    expect(now.notes).toEqual([
      { title: 'Back again', text: 'After a clear.', version: 3, writtenAt: expect.any(Number) },
      { title: 'Only note', text: null, version: 2, writtenAt: expect.any(Number) },
    ])
  })
})
