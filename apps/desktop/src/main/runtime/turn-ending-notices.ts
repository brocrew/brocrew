import type { RuntimeChangeMessage } from '../../shared/runtime-ipc'
import { committedChangesOf } from '../database/committed-changes'
import type { AppDatabase } from '../db/session-store'

/**
 * Tells the windows how each turn ended, out of what the write that closed it already held, so
 * a list that says how a conversation's last turn ended follows it without being read again.
 */
export function announceTurnEndings(
  db: AppDatabase,
  announce: (message: RuntimeChangeMessage) => void,
): () => void {
  return committedChangesOf(db).listen((change) => {
    if (!change.resync && change.ended.length > 0)
      announce({ what: 'turn-endings', endings: change.ended })
  })
}
