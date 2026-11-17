import type { SessionStore } from '../../../db/session-store'
import type { SessionAdoption } from '../../session-adoption'

export function createSqliteSessionAdoption(
  store: Pick<SessionStore, 'findByProviderRef' | 'nameItsLaunch' | 'refreshAdopted' | 'adopt'>,
  newSessionId: () => string,
): SessionAdoption {
  return {
    async adoptDiscoveredSession(source, current) {
      const known = store.findByProviderRef(source.provider, source.sessionId)
      if (known !== null) {
        const named = !current.runningSessionIds.includes(known) && store.nameItsLaunch(known, {
          provider: source.provider,
          sessionId: source.sessionId,
          cwd: source.cwd,
          rotation: 0,
        })
        const descentsLearned = store.refreshAdopted(known, source.updatedAt, source.child)
        return {
          adopted: 0, alreadyKnown: 1, named: named ? 1 : 0,
          descentsLearned: descentsLearned ? 1 : 0,
        }
      }
      const registeredKeys = current.registered.flatMap((session) => [
        `${session.provider}\u0000${session.sessionId}`,
        `${session.provider}\u0000cwd:${session.cwd}`,
      ])
      if (
        registeredKeys.includes(`${source.provider}\u0000${source.sessionId}`) ||
        registeredKeys.includes(`${source.provider}\u0000cwd:${source.cwd}`)
      ) return { adopted: 0, alreadyKnown: 1, named: 0, descentsLearned: 0 }
      const id = newSessionId()
      store.adopt({
        id,
        provider: source.provider,
        sessionId: source.sessionId,
        cwd: source.cwd,
        profileId: source.profileId,
        updatedAt: source.updatedAt,
        createdAt: source.createdAt,
        ...(source.child ? { child: source.child } : {}),
      })
      return {
        adopted: 1, alreadyKnown: 0, named: 0, descentsLearned: source.child ? 1 : 0,
      }
    },
  }
}
