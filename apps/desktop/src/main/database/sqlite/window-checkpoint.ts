import type { SessionStore } from '../../db/session-store'
import type { WindowCheckpoint } from '../window-checkpoint'

export function asyncWindowCheckpoint(
  store: () => Pick<SessionStore, 'keepWindowFoldCheckpoint'>,
): WindowCheckpoint {
  return {
    async keep(madeBy, rows, seenAt) {
      return store().keepWindowFoldCheckpoint(madeBy, rows, seenAt)
    },
  }
}
