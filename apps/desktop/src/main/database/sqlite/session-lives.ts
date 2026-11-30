import type { SessionStore } from '../../db/session-store'
import type { SessionLives } from '../session-lives'

/** A conversation's ending over today's synchronous store; the terminal write keeps its transaction. */
export function asyncSessionLives(
  store: () => Pick<
    SessionStore,
    'atomically' | 'closedByTheQuit' | 'forgetALaunchThatWroteNothing' | 'terminate'
  >,
): SessionLives {
  return {
    async terminate(sessionId, status, reason, at, launchedAs) {
      const rows = store()
      return rows.atomically(() => {
        const abandoned = rows.terminate(sessionId, status, reason, at)
        if (launchedAs !== null) rows.forgetALaunchThatWroteNothing(sessionId, launchedAs)
        return abandoned
      })
    },
    async closedByTheQuit(sessionIds, at) {
      store().closedByTheQuit(sessionIds, at)
    },
  }
}
