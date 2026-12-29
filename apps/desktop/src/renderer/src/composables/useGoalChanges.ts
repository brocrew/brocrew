import type { WindowDid } from '../../../shared/asked-of-window'
import { useClientApi } from '../client-provider/injection'
import type { ResolveMessageLink } from '../lib/message-links'
import { conversationCalled, did, not } from '../lib/window-did'

/** Sets and clears a conversation's current goal, as the person does on its agent's card. */
export function useGoalChanges(resolveLink: ResolveMessageLink) {
  const client = useClientApi()

  async function set(target: string, text: string): Promise<WindowDid> {
    const found = await conversationCalled(resolveLink, target)
    if ('done' in found) return found
    if (!('sessionId' in found.opens)) return not('That is an agent, not a conversation.')
    const conversation = found.opens.sessionId
    const saved = await client.screen.setCurrentRules({ conversation, text })
    if (!saved.ok) return not(saved.reason)
    const name = found.title ?? target
    return did(
      text === ''
        ? `${name} has no current goal any more.`
        : `The current goal of ${name} is now: ${text}`,
    )
  }

  return {
    'set-goal': ({ target, name }: { target: string; name: string }) => set(target, name),
    'clear-goal': ({ target }: { target: string }) => set(target, ''),
  }
}
