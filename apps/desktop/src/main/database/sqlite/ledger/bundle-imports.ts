import type { SessionStore } from '../../../db/session-store'
import type { BundleImports } from '../../bundle-imports'

export function asyncBundleImports(
  store: () => Pick<SessionStore, 'associateBundleSource' | 'findByProviderRef' | 'importSnapshot'>,
): BundleImports {
  return {
    async takeIn(bundle, terms) {
      const rows = store()
      const existing = rows.findByProviderRef(bundle.provider, bundle.providerSessionId)
      if (existing !== null) {
        rows.associateBundleSource(existing, bundle.sourceIds, bundle.ledger)
        return { sessionId: existing, already: true }
      }
      const snapshot = terms.asNew()
      rows.importSnapshot(snapshot)
      return { sessionId: snapshot.session.id, already: false }
    },
  }
}
