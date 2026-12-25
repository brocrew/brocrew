import { resolve } from 'node:path'
import type { AppDatabase } from '../../../db/connection'
import { expandHome } from '../../../expand-home'
import type { ConversationFolder } from '../../../storage/own-folders'

/**
 * Every conversation's folder, the last active first, and the folders those that run were given with
 * their tasks. `running` names conversations whose program is up or on its way, which the record says
 * only once it has started.
 */
export function conversationFolders(
  db: AppDatabase,
  running: ReadonlySet<string>,
): readonly ConversationFolder[] {
  const own = (
    db
      .prepare(
        `SELECT id, profile_id AS profile, cwd, status NOT IN ('ended', 'errored') AS live
           FROM provider_session ORDER BY updated_at DESC, id DESC`,
      )
      .all() as { id: string; profile: string | null; cwd: string; live: number }[]
  ).map(({ id, profile, cwd, live }) => ({
    id,
    profile,
    cwd,
    running: live === 1 || running.has(id),
  }))
  const given = db.prepare(
    `SELECT work.folder AS folder, giver.cwd AS from_cwd
       FROM work LEFT JOIN provider_session AS giver ON giver.id = work.given_by_session_id
      WHERE work.owner_session_id = ? AND work.folder IS NOT NULL`,
  )
  return own.flatMap((one) => [
    one,
    ...(one.running
      ? (given.all(one.id) as { folder: string; from_cwd: string | null }[]).map((row) => ({
          ...one,
          cwd: resolve(row.from_cwd ?? one.cwd, expandHome(row.folder.trim())),
        }))
      : []),
  ])
}
