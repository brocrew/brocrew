import type { AServiceWorld } from './a-service-world'

/** What a refused give must leave as it was. */
export function dispatchState(world: AServiceWorld) {
  return {
    identities: world.store.agentIdentities().length,
    conversations: world.conversationsRecorded(),
    pieces: world.db.prepare('SELECT 1 FROM work').all().length,
    queuedOrGiven: world.db
      .prepare("SELECT 1 FROM events WHERE type IN ('message_queued', 'work_given')")
      .all().length,
  }
}
