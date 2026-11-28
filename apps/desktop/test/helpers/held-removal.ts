import type * as ConversationFiles from '../../src/main/conversation-files'

/** A delete's file removals, held while `held` is set: a test acts between the commit and them. */
export const removal = { held: null as Promise<void> | null, started: 0 }

/** `conversation-files` with its removal held by {@link removal}: a `vi.mock` factory's answer. */
export async function withRemovalsHeld(
  importOriginal: <T>() => Promise<T>,
): Promise<typeof ConversationFiles> {
  const real = await importOriginal<typeof ConversationFiles>()
  return {
    ...real,
    removeFromHome: async (...args: Parameters<typeof real.removeFromHome>) => {
      removal.started++
      if (removal.held !== null) await removal.held
      return real.removeFromHome(...args)
    },
  }
}
