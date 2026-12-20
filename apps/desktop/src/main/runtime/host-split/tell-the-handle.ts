import type { SessionHandle } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'

/**
 * Tells a running conversation's provider handle the model or effort it takes from its next turn,
 * and warns, not throws, when the provider refuses: the record already holds what was meant.
 */
export function tellTheHandle(
  handle: Pick<SessionHandle, 'setModel' | 'setReasoningEffort'>,
  conversation: string,
  settings: { readonly model?: string; readonly effort?: { readonly value: string | undefined } },
): void {
  const notTaken =
    (what: string) =>
    (error: unknown): void =>
      console.warn(`runtime host: ${conversation} did not take the ${what}: ${errorMessage(error)}`)
  if (settings.model !== undefined) void handle.setModel(settings.model).catch(notTaken('model'))
  if (settings.effort !== undefined) {
    void handle.setReasoningEffort(settings.effort.value).catch(notTaken('effort'))
  }
}
