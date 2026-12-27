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
  readonly addedAt: number
}

export function personDocumentsIn(db: AppDatabase) {
  const insert = db.prepare(`INSERT INTO person_document
    (id, conversation, connection, path, title, added_at)
    VALUES (@id, @conversation, @connection, @path, @title, @addedAt)`)
  const read = `SELECT id, conversation, connection, path, title, added_at AS addedAt
    FROM person_document`
  const all = db.prepare(`${read} ORDER BY added_at, id`)
  const byId = db.prepare(`${read} WHERE id = ?`)
  return {
    add: (row: DocumentRow): void => {
      insert.run(row)
    },
    all: () => all.all() as DocumentRow[],
    find: (id: string) => byId.get(id) as DocumentRow | undefined,
  }
}

export type PersonDocumentStore = ReturnType<typeof personDocumentsIn>
