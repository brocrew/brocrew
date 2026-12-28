import type { AppDatabase } from '../../../db/connection'

/**
 * One file or folder an agent put in the person's Files: where it is, never what is in it. A
 * folder's path ends with a separator.
 */
export interface DocumentRow {
  readonly id: string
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
  readonly firstShownAt: number | null
  readonly changedShownAt: number | null
}

export function personDocumentsIn(db: AppDatabase) {
  const insert = db.prepare(`INSERT INTO person_document
    (id, connection, path, title, about, added_at)
    VALUES (@id, @connection, @path, @title, @about, @addedAt)`)
  const read = `SELECT id, connection, path, title, about, added_at AS addedAt
    FROM person_document`
  const all = db.prepare(`${read} ORDER BY added_at, id`)
  const byId = db.prepare(`${read} WHERE id = ?`)
  const describe = db.prepare(`UPDATE person_document
    SET title = ?, about = ?, connection = coalesce(?, connection)
    WHERE id = ?`)
  const shown = db.prepare(`SELECT session_id AS conversation,
      json_extract(payload, '$.document') AS document, max(created_at) AS at,
      min(CASE WHEN json_extract(payload, '$.isNew') = 1 THEN created_at END) AS firstShownAt,
      max(CASE WHEN json_extract(payload, '$.isNew') = 0
        AND json_type(payload, '$.words') = 'text' THEN created_at END) AS changedShownAt
    FROM events INDEXED BY events_kind_owner_idx
    WHERE type = 'document_shown' AND json_valid(payload)
      AND json_extract(payload, '$.document') IS NOT NULL
    GROUP BY session_id, document ORDER BY at DESC`)

  const lately = db.prepare(`SELECT json_extract(payload, '$.document') AS document
    FROM events INDEXED BY events_kind_owner_idx
    WHERE type = 'document_shown' AND session_id IN (SELECT value FROM json_each(?))
      AND json_valid(payload) AND json_extract(payload, '$.document') IS NOT NULL
    GROUP BY document ORDER BY max(created_at) DESC, max(ordinal) DESC LIMIT 10`)
  const link = db.prepare(`SELECT json_extract(payload, '$.title') AS title,
      json_extract(payload, '$.about') AS about
    FROM events INDEXED BY events_kind_owner_idx
    WHERE type = 'document_shown' AND json_valid(payload)
      AND json_extract(payload, '$.document') IS NULL AND json_extract(payload, '$.path') = ?
    ORDER BY created_at DESC, ordinal DESC LIMIT 1`)

  return {
    add: (row: DocumentRow): void => {
      insert.run(row)
    },
    all: () => all.all() as DocumentRow[],
    find: (id: string) => byId.get(id) as DocumentRow | undefined,
    /** Its latest description, and an enabled connection when the original was removed. */
    describe(id: string, title: string, about: string | null, connection: string | null = null) {
      describe.run(title, about, connection, id)
    },
    /** The documents shown last in a conversation, by all its ids, the latest first: at most ten. */
    lately: (conversations: readonly string[]) =>
      (lately.all(JSON.stringify(conversations)) as { readonly document: string }[]).map(
        ({ document }) => document,
      ),
    /** What was said last of a web address; undefined if it was never shown. */
    link: (address: string) =>
      link.get(address) as Pick<DocumentRow, 'title' | 'about'> | undefined,
    /** Each document with each conversation it was shown in and when it last was, newest first. */
    shown: () => shown.all() as ShownIn[],
  }
}

export type PersonDocumentStore = ReturnType<typeof personDocumentsIn>
