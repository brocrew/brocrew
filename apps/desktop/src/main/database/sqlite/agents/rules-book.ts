import type { SessionStore } from '../../../db/session-store'
import type { AgentCreationBook, AgentRulesBook, InTheSameWrite } from '../../agents'

type RulesStore = Pick<
  SessionStore,
  'atomically' | 'markInstructionsSeen' | 'undoOwnInstructions' | 'writeOwnInstructions'
>

/**
 * One transaction: `write`, and the step when it wrote. What the step answers runs once the
 * transaction is kept.
 */
function writtenWith<T>(
  store: RulesStore,
  write: () => T | null,
  inTheSameWrite: InTheSameWrite,
): T | null {
  let onceKept = (): void => {}
  const written = store.atomically(() => {
    onceKept = () => {}
    const version = write()
    if (version !== null) onceKept = inTheSameWrite()
    return version
  })
  onceKept()
  return written
}

/** An agent's standing rules over today's synchronous store. */
export function asyncAgentRulesBook(store: () => RulesStore): AgentRulesBook {
  return {
    async writeRulesEndingAsks(said, at, inTheSameWrite) {
      const rules = store()
      return writtenWith(rules, () => rules.writeOwnInstructions(said, at), inTheSameWrite)
    },
    async undoRulesEndingAsks(profileSlug, expectedVersion, by, at, inTheSameWrite) {
      const rules = store()
      return writtenWith(
        rules,
        () => rules.undoOwnInstructions(profileSlug, expectedVersion, by, at),
        inTheSameWrite,
      )
    },
    async endAsks(inTheWrite) {
      const onceKept = store().atomically(inTheWrite)
      onceKept?.()
      return onceKept !== null
    },
    async markInstructionsSeen(profileSlug, version, by) {
      return store().markInstructionsSeen(profileSlug, version, by)
    },
  }
}

/** Agent creation over today's synchronous store; each command is one store call. */
export function asyncAgentCreationBook(
  store: () => Pick<
    SessionStore,
    'createAgentIdentity' | 'writeOwnInstructions' | 'saveProviderIfNoneIsSaved'
  >,
): AgentCreationBook {
  return {
    async createAgentIdentity(said, by) {
      return store().createAgentIdentity(said, by)
    },
    async writeItsFirstRules(said, at) {
      return store().writeOwnInstructions(said, at)
    },
    async keepItsFirstProvider(profileSlug, provider) {
      return store().saveProviderIfNoneIsSaved(profileSlug, provider)
    },
  }
}
