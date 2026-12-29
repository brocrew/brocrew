import { nextTick } from 'vue'
import type { WindowDid } from '../../../shared/asked-of-window'
import type { ConversationIdentity } from '../../../shared/conversation-title'
import { parseLinkTarget } from '../../../shared/link-resolution'
import { agentName, type AgentIdentityName } from '../../../shared/runtime-ipc'
import { agentsCalled } from '../../../shared/same-name'
import { linkFailureReason, type ResolveMessageLink } from './message-links'

/** How something the assistant asked of the window ended. */
export const did = (says: string): WindowDid => ({ done: true, says })
export const not = (says: string): WindowDid => ({ done: false, says })
export const maybe = (says: string): WindowDid => ({ done: false, known: false, says })

/**
 * The same links, with each conversation called by its title as the rail shows it. One without a
 * title is called by its address: its agent can have many.
 */
export const byTheirTitles =
  (
    resolveLink: ResolveMessageLink,
    read: (input: { sessionIds: string[] }) => Promise<readonly ConversationIdentity[]>,
  ): ResolveMessageLink =>
  async (link) => {
    const answer = await resolveLink(link)
    if (answer.opens === null || !('sessionId' in answer.opens)) return answer
    try {
      const [identity] = await read({ sessionIds: [answer.opens.sessionId] })
      if (identity === undefined) return answer
      return { ...answer, title: identity.profileFallback ? identity.address : identity.title }
    } catch {
      // Its name only goes into what is said of it.
      return answer
    }
  }

/** What this address, id or link leads to, or why nowhere. */
export async function conversationCalled(resolveLink: ResolveMessageLink, target: string) {
  const link =
    parseLinkTarget(target) === null
      ? `brocrew://conversation/${encodeURIComponent(target)}`
      : target
  const answer = await resolveLink(link)
  if (answer.state === 'none') return not(`Nothing is called ${target}.`)
  if (answer.opens === null) return not(linkFailureReason(answer))
  return { ...answer, opens: answer.opens }
}

/** The conversation this leads to, with what it is called, or why there is none. */
export async function theConversation(resolveLink: ResolveMessageLink, target: string) {
  const found = await conversationCalled(resolveLink, target)
  if ('done' in found) return found
  if (!('sessionId' in found.opens)) return not('That is an agent, not a conversation.')
  return { sessionId: found.opens.sessionId, name: found.title ?? target }
}

/** The one agent called this, by its own name or the one it is shown with, or why there is none. */
export function agentCalled(
  called: string,
  known: readonly AgentIdentityName[] | null,
): WindowDid | { id: string; slug: string; name: string } {
  if (known === null) return not('The agents could not be read yet. Try again in a moment.')
  const found = agentsCalled(called, known)
  const [agent] = found
  if (agent === undefined) return not(`There is no agent called ${called}.`)
  if (found.length > 1)
    return not(`Several agents are called ${called}: ${found.map(({ slug }) => slug).join(', ')}.`)
  return { id: agent.id, slug: agent.slug, name: agentName(agent.slug, known) }
}

/** The keyboard stays in the box it was in: the assistant acted, and nobody pressed anything. */
export async function keepingTheKeyboard<Did>(act: () => Promise<Did>): Promise<Did> {
  const keyboard = document.activeElement
  const said = await act()
  await nextTick()
  const now = document.activeElement
  if (
    keyboard instanceof HTMLElement &&
    now !== keyboard &&
    !now?.matches('input, textarea') &&
    keyboard.matches('input, textarea') &&
    keyboard.checkVisibility()
  )
    keyboard.focus({ preventScroll: true })
  return said
}
