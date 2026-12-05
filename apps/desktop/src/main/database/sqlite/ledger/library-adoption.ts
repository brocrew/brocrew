import type { SessionStore } from '../../../db/session-store'
import type { LibraryAdoption } from '../../library-adoption'

export function asyncLibraryAdoption(
  store: Pick<
    SessionStore,
    'adopt' | 'findByProviderRef' | 'learnDescent' | 'nameItsLaunch' | 'refreshAdopted'
  >,
): LibraryAdoption {
  return {
    async recordDiscovered(session, terms) {
      const known = store.findByProviderRef(session.provider, session.sessionId)
      if (known !== null) {
        // A launch of ours that never got its ref is given the one read here, if it is not running.
        // The name stands whatever the refresh after it does; the refresh is one write of its own.
        const named =
          terms.mayName(known) &&
          store.nameItsLaunch(known, {
            provider: session.provider,
            sessionId: session.sessionId,
            cwd: session.cwd,
            rotation: 0,
          })
        const refreshed = store.refreshAdopted(known, session.updatedAt, session.child)
        return { kind: 'known', id: known, named, ...refreshed }
      }
      if (terms.isRunning(session)) return { kind: 'running' }
      const id = terms.newId()
      store.adopt({
        id,
        provider: session.provider,
        sessionId: session.sessionId,
        cwd: session.cwd,
        profileId: session.profileId,
        updatedAt: session.updatedAt,
        createdAt: session.createdAt,
        connectionId: terms.connectionIdFor(session.provider),
        // Recorded here or nowhere: discovery reads the descent only while the provider holds the thread.
        ...(session.child ? { child: session.child } : {}),
      })
      return { kind: 'recorded', id }
    },
    async learnDescent(id, child) {
      return store.learnDescent(id, child)
    },
    async adoptFromHome(said) {
      // The lookup runs in the same step as the insert, so a row recorded meanwhile is not doubled.
      const held = store.findByProviderRef(said.provider, said.sessionId)
      if (held !== null) return held
      store.adopt(said)
      return said.id
    },
  }
}
