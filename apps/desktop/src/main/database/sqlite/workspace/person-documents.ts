import type { AppDatabase } from '../../../db/connection'

/** One file an agent put in the person's Files: where it is, never what is in it. */
export interface DocumentRow {
  readonly id: string
  /** The conversation it was added in. It may have been deleted since. */
  readonly conversation: string
  /** The connection of the server it is on; null for this computer. */
  readonly connection: string | null
  readonly path: string
  readonly title: string
  /** What it is for, as an agent said it. */
  readonly about: string | null
  readonly addedAt: number
}

interface ShownIn {
  readonly document: string
  readonly conversation: string
  readonly at: number
}

export function personDocumentsIn(db: AppDatabase) {
  const insert = db.prepare(`INSERT INTO person_document
    (id, conversation, connection, path, title, about, added_at)
    VALUES (@id, @conversation, @connection, @path, @title, @about, @addedAt)`)
  const read = `SELECT id, conversation, connection, path, title, about, added_at AS addedAt
    FROM person_document`
  const all = db.prepare(`${read} ORDER BY added_at, id`)
  const byId = db.prepare(`${read} WHERE id = ?`)
  const describe = db.prepare('UPDATE person_document SET title = ?, about = ? WHERE id = ?')
  const shown = db.prepare(`SELECT session_id AS conversation,
      json_extract(payload, '$.document') AS document, max(created_at) AS at
    FROM events INDEXED BY events_kind_owner_idx
    WHERE type = 'document_shown' AND json_valid(payload)
    GROUP BY session_id, document ORDER BY at DESC`)

  return {
    add: (row: DocumentRow): void => {
      insert.run(row)
    },
    all: () => all.all() as DocumentRow[],
    find: (id: string) => byId.get(id) as DocumentRow | undefined,
    /** Its title and what it is for, as said last. */
    describe: (id: string, title: string, about: string | null): void => {
      describe.run(title, about, id)
    },
    /** Each document with each conversation it was shown in and when it last was, newest first. */
    shown: () => shown.all() as ShownIn[],
  }
}

export type PersonDocumentStore = ReturnType<typeof personDocumentsIn>
