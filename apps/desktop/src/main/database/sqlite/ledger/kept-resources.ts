import type { SessionStore } from '../../../db/session-store'
import type { KeptResources } from '../../kept-resources'

export function sqliteKeptResources(
  store: Pick<SessionStore, 'atomically' | 'addResource'>,
): KeptResources {
  return {
    async keepResources(resources, at) {
      return store.atomically(() => resources.map((resource) => store.addResource(resource, at)))
    },
  }
}
