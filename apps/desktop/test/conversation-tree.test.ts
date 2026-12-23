import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import {
  conversationTree,
  deleteTheTree,
  handFilesOver,
  piecesHeldOutsideBelow,
  providerSessionsOf,
  removeRowsBeforeTheDelete,
} from '../src/main/db/conversation-tree'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'

/**
 * A conversation's tree, the pieces held outside it below its work, and its delete, on a real
 * database with every migration: the rows go together, below first, with the pieces held outside
 * below them, and nothing else outside the tree changes.
 */

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
let folder: string
let db: AppDatabase
let store: SessionStore

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'brobot2-tree-'))
  db = openDatabase(join(folder, 'brobot2.sqlite'))
  applyMigrations(db, migrations)
  store = createSessionStore(db)
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

function aConversation(id: string, parent?: string): string {
  store.create({
    id,
    provider: 'claude',
    cwd: folder,
    approvalMode: 'auto',
    profileId: 'pm',
    ...(parent === undefined ? {} : { parentSessionId: parent }),
  })
  return id
}

/** A piece owned by `owner`, given by `giver`, below `parent`, with one kept file. */
function aPiece(
  id: string,
  owner: string,
  giver: string | null,
  parent: string | null,
  sha: string,
): void {
  db.prepare(
    `INSERT INTO work
       (id, parent_id, number, owner_session_id, given_by_session_id, title, brief, created_at)
     VALUES (?, ?, (SELECT coalesce(max(number), 0) + 1 FROM work WHERE parent_id IS ?), ?, ?,
             'a piece', 'its brief', 1)`,
  ).run(id, parent, parent, owner, giver)
  db.prepare(
    `INSERT INTO work_resource (id, work_id, role, sha256, name, bytes, added_by_session_id, created_at)
     VALUES (?, ?, 'input', ?, 'notes.md', 3, ?, 1)`,
  ).run(`res_${id}`, id, sha, owner)
}

const rootPieceOf = (conversation: string): string =>
  (
    db
      .prepare(`SELECT id FROM work WHERE owner_session_id = ? AND parent_id IS NULL`)
      .get(conversation) as {
      id: string
    }
  ).id

describe('a conversation tree', () => {
  it('is the conversation, then each below it', () => {
    aConversation('a')
    aConversation('b', 'a')
    aConversation('c', 'b')
    aConversation('z')
    expect(conversationTree(db, 'a')).toEqual(['a', 'b', 'c'])
    expect(conversationTree(db, 'b')).toEqual(['b', 'c'])
    expect(conversationTree(db, 'nobody')).toEqual([])
  })

  it('is deleted whole, below first, with its pieces and records, and nothing else', () => {
    aConversation('a')
    aConversation('b', 'a')
    aConversation('z')
    const shared = 'a'.repeat(64)
    const only = 'b'.repeat(64)
    aPiece('w_b', 'b', 'a', rootPieceOf('a'), only)
    aPiece('w_z', 'z', null, rootPieceOf('z'), shared)
    db.prepare(`UPDATE work_resource SET sha256 = ? WHERE id = 'res_w_b'`).run(shared)
    aPiece('w_b2', 'b', 'a', 'w_b', only)
    store.append('a', 0, { type: 'user_turn', text: 'mine' }, 1)
    store.append('z', 0, { type: 'user_turn', text: 'theirs' }, 1)

    const deleted = deleteTheTree(db, conversationTree(db, 'a'))

    // The file another conversation's piece still names stays; the one nothing names may go.
    expect(deleted.filesNoOneNames).toEqual([{ sha256: only, name: 'notes.md' }])
    expect(store.recordedOne('a')).toBeNull()
    expect(store.recordedOne('b')).toBeNull()
    const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n
    expect(count(`SELECT count(*) AS n FROM events WHERE session_id IN ('a', 'b')`)).toBe(0)
    expect(count(`SELECT count(*) AS n FROM work WHERE owner_session_id IN ('a', 'b')`)).toBe(0)
    expect(count(`SELECT count(*) AS n FROM work_resource WHERE work_id IN ('w_b', 'w_b2')`)).toBe(
      0,
    )
    // The conversation outside the tree is as it was.
    expect(store.recordedOne('z')).not.toBeNull()
    expect(store.events('z')).toHaveLength(1)
    expect(count(`SELECT count(*) AS n FROM work_resource WHERE work_id = 'w_z'`)).toBe(1)
  })
})

describe('the pieces held outside a tree below its work', () => {
  it('are none for a tree whose work only it holds, or that holds work given from outside', () => {
    aConversation('a')
    aConversation('b', 'a')
    aConversation('z')
    aPiece('w_b', 'b', 'a', rootPieceOf('a'), 'c'.repeat(64))
    aPiece('w_b2', 'b', 'z', rootPieceOf('z'), 'd'.repeat(64))
    expect(piecesHeldOutsideBelow(db, ['a', 'b'])).toEqual([])
  })

  it('are every one at any depth, deepest first, through its own pieces too', () => {
    aConversation('a')
    aConversation('b', 'a')
    aConversation('z')
    aConversation('y')
    // a gives b a piece, b gives z one under it, z gives y one under that.
    aPiece('w_b', 'b', 'a', rootPieceOf('a'), 'c'.repeat(64))
    aPiece('w_z', 'z', 'b', 'w_b', 'd'.repeat(64))
    aPiece('w_y', 'y', 'z', 'w_z', 'e'.repeat(64))
    aPiece('w_y2', 'y', null, rootPieceOf('y'), 'f'.repeat(64))
    expect(piecesHeldOutsideBelow(db, ['a', 'b'])).toEqual(['w_y', 'w_z'])
  })
})

describe('a tree’s delete, with a file it added to outside work', () => {
  it('leaves the file with that work, as its holder’s', () => {
    aConversation('a')
    aConversation('z')
    aPiece('w_z', 'z', null, rootPieceOf('z'), 'f'.repeat(64))
    db.prepare(`UPDATE work_resource SET added_by_session_id = 'a' WHERE id = 'res_w_z'`).run()

    const deleted = deleteTheTree(db, conversationTree(db, 'a'))

    expect(deleted.filesNoOneNames).toEqual([])
    expect(store.recordedOne('a')).toBeNull()
    expect(
      db
        .prepare(`SELECT work_id, added_by_session_id FROM work_resource WHERE id = 'res_w_z'`)
        .get(),
    ).toEqual({ work_id: 'w_z', added_by_session_id: 'z' })
  })
})

describe('a tree’s delete, with outside work below its own', () => {
  it('removes each outside piece below its work, with its files, and nothing else of their holders', () => {
    aConversation('a')
    aConversation('z')
    aConversation('y')
    const below = 'e'.repeat(64)
    const deeper = 'f'.repeat(64)
    // z holds a piece a gave it; y holds one z gave it under that; y also has work of its own.
    aPiece('w_z', 'z', 'a', rootPieceOf('a'), below)
    aPiece('w_y', 'y', 'z', 'w_z', deeper)
    aPiece('w_y2', 'y', null, rootPieceOf('y'), 'a'.repeat(64))

    const deleted = deleteTheTree(db, conversationTree(db, 'a'))

    expect(deleted.filesNoOneNames).toEqual(
      expect.arrayContaining([
        { sha256: below, name: 'notes.md' },
        { sha256: deeper, name: 'notes.md' },
      ]),
    )
    expect(deleted.filesNoOneNames).toHaveLength(2)
    const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n
    expect(count(`SELECT count(*) AS n FROM work WHERE id IN ('w_z', 'w_y')`)).toBe(0)
    expect(count(`SELECT count(*) AS n FROM work_resource WHERE work_id IN ('w_z', 'w_y')`)).toBe(0)
    expect(store.recordedOne('z')).not.toBeNull()
    expect(store.recordedOne('y')).not.toBeNull()
    expect(count(`SELECT count(*) AS n FROM work WHERE id = 'w_y2'`)).toBe(1)
    expect(count(`SELECT count(*) AS n FROM work_resource WHERE work_id = 'w_y2'`)).toBe(1)
  })

  it('keeps a file one outside holder sent another with the one it was sent to', () => {
    aConversation('a')
    aConversation('z')
    aConversation('y')
    aPiece('w_z', 'z', 'a', rootPieceOf('a'), 'e'.repeat(64))
    aPiece('w_y', 'y', 'a', rootPieceOf('a'), 'f'.repeat(64))
    const sent = `res_${'2'.repeat(32)}`
    db.prepare(`UPDATE work_resource SET id = ? WHERE id = 'res_w_z'`).run(sent)
    store.append('z', 0, { type: 'message_sent', to: 'y', text: 'the notes' } as never, 1)
    store.append('y', 0, { type: 'user_turn', text: `the notes, ${sent}` }, 1)

    deleteTheTree(db, conversationTree(db, 'a'))

    expect(
      db.prepare(`SELECT work_id, added_by_session_id FROM work_resource WHERE id = ?`).get(sent),
    ).toEqual({ work_id: rootPieceOf('y'), added_by_session_id: 'y' })
  })

  it('keeps a file an outside holder sent on with the conversation it sent it to', () => {
    aConversation('a')
    aConversation('z')
    aConversation('y')
    aPiece('w_z', 'z', 'a', rootPieceOf('a'), 'e'.repeat(64))
    const sent = `res_${'1'.repeat(32)}`
    db.prepare(`UPDATE work_resource SET id = ? WHERE id = 'res_w_z'`).run(sent)
    store.append('z', 0, { type: 'message_sent', to: 'y', text: 'the notes' } as never, 1)
    store.append('y', 0, { type: 'user_turn', text: `the notes, ${sent}` }, 1)

    const deleted = deleteTheTree(db, conversationTree(db, 'a'))

    expect(deleted.filesNoOneNames).toEqual([])
    expect(
      db.prepare(`SELECT work_id, added_by_session_id FROM work_resource WHERE id = ?`).get(sent),
    ).toEqual({ work_id: rootPieceOf('y'), added_by_session_id: 'y' })
  })
})

describe('the provider sessions a conversation had', () => {
  it('are its own, its launch’s, each later life’s, and the threads it started', () => {
    aConversation('a')
    // A life a clear moved to; the row's reference then moves on to a later one.
    store.append(
      'a',
      0,
      {
        type: 'conversation_reset',
        ref: { provider: 'claude', sessionId: 'cleared', cwd: '/elsewhere', rotation: 1 },
      } as never,
      1,
    )
    db.prepare(`UPDATE provider_session SET external_ref = ?, launched_as = ? WHERE id = 'a'`).run(
      JSON.stringify({ provider: 'claude', sessionId: 'now', cwd: '/w', rotation: 2 }),
      'first',
    )
    store.append(
      'a',
      1,
      { type: 'sub_agent', agentId: 'thread-1', phase: 'started', idKind: 'thread' } as never,
      1,
    )
    expect(providerSessionsOf(db, 'a')).toEqual([
      { sessionId: 'now', cwd: '/w' },
      { sessionId: 'first', cwd: folder },
      { sessionId: 'cleared', cwd: '/elsewhere' },
      { sessionId: 'thread-1', cwd: folder },
    ])
  })
})

describe('a tree’s files sent on to a conversation outside it, handed over before its rows go', () => {
  let next = 100
  const append = (conversation: string, event: Record<string, unknown>): void => {
    db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, 0, ?, ?, ?, 1)`,
    ).run(`${conversation}-${next}`, conversation, next, event.type, JSON.stringify(event))
    next++
  }
  const SENT = `res_${'3'.repeat(32)}`
  const sha = 'e'.repeat(64)

  /** `a` holds a piece with a file it sent to `y` (outside) in a message; `b` is below `a`. */
  function aTreeThatSentAFile(receiverHistory = 0): string[] {
    aConversation('a')
    aConversation('b', 'a')
    aConversation('y')
    aPiece('w_a', 'a', null, rootPieceOf('a'), sha)
    db.prepare(`UPDATE work_resource SET id = ? WHERE id = 'res_w_a'`).run(SENT)
    for (const id of ['a', 'b']) {
      append(id, { type: 'status', state: 'idle' })
      append(id, { type: 'message_queued', messageId: 'm', text: 'words', kind: 'work' })
      append(id, { type: 'turn', state: 'completed' })
    }
    append('a', { type: 'message_sent', to: 'y', text: 'the notes' })
    for (let n = 0; n < receiverHistory; n++)
      append('y', { type: 'user_turn', text: `a talk ${n}` })
    append('y', { type: 'user_turn', text: `the notes, ${SENT}` })
    return conversationTree(db, 'a')
  }
  const fileIsWith = (conversation: string): boolean =>
    (
      db.prepare(`SELECT work_id FROM work_resource WHERE id = ?`).get(SENT) as
        { work_id: string } | undefined
    )?.work_id === rootPieceOf(conversation)
  const rowsOfTheTree = (tree: readonly string[]): number =>
    (
      db
        .prepare(
          `SELECT count(*) AS n FROM events WHERE session_id IN (SELECT value FROM json_each(?))`,
        )
        .get(JSON.stringify(tree)) as { n: number }
    ).n
  const batchesAreRemoved = (tree: readonly string[], stopAfter = Infinity): void => {
    let batches = 0
    for (const stage of ['what-the-window-does-not-show', 'the-rest'] as const)
      for (const id of tree)
        while (batches < stopAfter && removeRowsBeforeTheDelete(db, id, tree, stage) > 0) batches++
  }

  it('moves to the conversation it was sent to, and leaves the tree and its rows as they were', () => {
    const tree = aTreeThatSentAFile()
    const rows = rowsOfTheTree(tree)

    handFilesOver(db, tree)

    expect(fileIsWith('y')).toBe(true)
    expect(conversationTree(db, 'a')).toEqual(tree)
    expect(rowsOfTheTree(tree)).toBe(rows)
    expect(db.prepare(`SELECT 1 FROM work WHERE id = 'w_a'`).get()).toBeDefined()
  })

  it('lets every row the delete does not read go in batches, though a file is held', () => {
    const tree = aTreeThatSentAFile()
    handFilesOver(db, tree)

    batchesAreRemoved(tree)

    expect(rowsOfTheTree(tree)).toBe(0)
    expect(fileIsWith('y')).toBe(true)
  })

  it('keeps a file sent on whatever the receiver’s history, through the delete to its end', () => {
    const tree = aTreeThatSentAFile(2_000)
    handFilesOver(db, tree)
    batchesAreRemoved(tree)

    const deleted = deleteTheTree(db, tree)

    expect(fileIsWith('y')).toBe(true)
    expect(deleted.filesNoOneNames).toEqual([])
    expect(db.prepare(`SELECT 1 FROM provider_session WHERE id = 'a'`).get()).toBeUndefined()
    expect(db.prepare(`SELECT 1 FROM provider_session WHERE id = 'y'`).get()).toBeDefined()
  })

  it.each([0, 1, 2, 4])(
    'keeps a file sent on when the delete stops after %i batches, whether or not it is run again',
    (stopAfter) => {
      const tree = aTreeThatSentAFile(50)
      handFilesOver(db, tree)
      batchesAreRemoved(tree, stopAfter)
      // The app is quit or killed here: the tree is still listed, and the file is with its receiver.
      expect(fileIsWith('y')).toBe(true)
      expect(db.prepare(`SELECT 1 FROM provider_session WHERE id = 'a'`).get()).toBeDefined()

      // Delete again: the hand-over finds nothing more to move and the delete goes on to its end.
      handFilesOver(db, tree)
      batchesAreRemoved(tree)
      const deleted = deleteTheTree(db, tree)

      expect(fileIsWith('y')).toBe(true)
      expect(deleted.filesNoOneNames).toEqual([])
    },
  )

  it('hands over what was sent even when the delete is run without the first step', () => {
    const tree = aTreeThatSentAFile()

    const deleted = deleteTheTree(db, tree)

    expect(fileIsWith('y')).toBe(true)
    expect(deleted.filesNoOneNames).toEqual([])
  })

  it('leaves a file nobody was sent with the tree, and names its bytes for removal', () => {
    aConversation('a')
    aConversation('b', 'a')
    aPiece('w_a', 'a', null, rootPieceOf('a'), sha)
    const tree = conversationTree(db, 'a')
    handFilesOver(db, tree)
    expect(db.prepare(`SELECT work_id FROM work_resource WHERE id = 'res_w_a'`).get()).toEqual({
      work_id: 'w_a',
    })
    batchesAreRemoved(tree)

    const deleted = deleteTheTree(db, tree)

    expect(deleted.filesNoOneNames).toEqual([{ sha256: sha, name: 'notes.md' }])
    expect(db.prepare(`SELECT 1 FROM work_resource WHERE id = 'res_w_a'`).get()).toBeUndefined()
  })

  it('moves nothing the second time', () => {
    const tree = aTreeThatSentAFile()
    handFilesOver(db, tree)
    const after = db
      .prepare(`SELECT id, work_id, added_by_session_id FROM work_resource ORDER BY id`)
      .all()

    handFilesOver(db, tree)

    expect(
      db.prepare(`SELECT id, work_id, added_by_session_id FROM work_resource ORDER BY id`).all(),
    ).toEqual(after)
  })
})
