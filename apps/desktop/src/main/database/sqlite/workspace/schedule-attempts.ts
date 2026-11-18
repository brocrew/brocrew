import type { AttemptsKept as AttemptsStorage } from '../../../schedule-attempts-file'
import { join } from 'node:path'
import type { AppDatabase } from '../lifecycle/connection'
import { importSideFile, objectIn } from './side-file-import'
import { createScheduleAttemptsOwner } from './schedule-attempts-owner'
import { MAX_ATTEMPT_CONVERSATIONS, SCHEDULE_ATTEMPTS_FILE } from '../../../schedule-attempts-file'
import type { AttemptsKept, ConversationAttempts, KeptAttempts } from '../../workspace'

export function scheduleAttemptsIn(database: AppDatabase): AttemptsStorage {
  const all = database.prepare('SELECT conversation_id AS id, record, at FROM schedule_attempt')
  return {
    read: () => ({
      conversations: Object.fromEntries(
        (all.all() as { id: string; record: string; at: number }[]).map(({ id, record, at }) => [
          id,
          { ...(JSON.parse(record) as Omit<ConversationAttempts, 'at'>), at },
        ]),
      ),
    }),
    write: database.transaction((kept: KeptAttempts) => replaceAttempts(database, kept)),
  }
}

export function createSqliteScheduleAttempts(database: AppDatabase): AttemptsKept {
  const storage = scheduleAttemptsIn(database)
  return createScheduleAttemptsOwner(storage.read, storage.write)
}

function replaceAttempts(database: AppDatabase, kept: KeptAttempts): void {
  const entries = Object.entries(kept.conversations)
  database
    .prepare(
      'DELETE FROM schedule_attempt WHERE conversation_id NOT IN (SELECT value FROM json_each(?))',
    )
    .run(JSON.stringify(entries.map(([id]) => id)))
  const insert = database.prepare(
    `INSERT INTO schedule_attempt (conversation_id, record, at) VALUES (?, ?, ?)
     ON CONFLICT(conversation_id) DO UPDATE SET record = excluded.record, at = excluded.at
     WHERE schedule_attempt.record IS NOT excluded.record OR schedule_attempt.at IS NOT excluded.at`,
  )
  for (const [id, { at, ...record }] of entries) insert.run(id, JSON.stringify(record), at)
  database
    .prepare(
      `DELETE FROM schedule_attempt WHERE conversation_id NOT IN
       (SELECT conversation_id FROM schedule_attempt ORDER BY at DESC LIMIT ?)`,
    )
    .run(MAX_ATTEMPT_CONVERSATIONS)
}

/** Imports `schedule-attempts.json` from `userData` once, skipping each record it cannot use. */
export function importScheduleAttemptsFile(database: AppDatabase, userData: string): void {
  importSideFile(database, join(userData, SCHEDULE_ATTEMPTS_FILE), (said) => {
    const conversations: Record<string, ConversationAttempts> = {}
    for (const [id, row] of Object.entries(objectIn(objectIn(said)['conversations']))) {
      const record = objectIn(row)
      const list = (value: unknown) => (Array.isArray(value) ? value : [])
      if (typeof record['at'] !== 'number') continue
      conversations[id] = {
        attempts: list(record['attempts']),
        admittedAt: typeof record['admittedAt'] === 'number' ? record['admittedAt'] : null,
        told: list(record['told']),
        runs: objectIn(record['runs']) as ConversationAttempts['runs'],
        notStartedSaid: objectIn(
          record['notStartedSaid'],
        ) as ConversationAttempts['notStartedSaid'],
        ...(typeof record['resetUnmarkedAt'] === 'number'
          ? { resetUnmarkedAt: record['resetUnmarkedAt'] }
          : {}),
        at: record['at'],
      }
    }
    replaceAttempts(database, { conversations })
  })
}
