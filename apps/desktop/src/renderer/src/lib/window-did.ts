import { nextTick } from 'vue'
import type { WindowDid } from '../../../shared/asked-of-window'
import { parseLinkTarget } from '../../../shared/link-resolution'
import { agentName, agentsCalled, type AgentIdentityName } from '../../../shared/runtime-ipc'
import { linkFailureReason, type ResolveMessageLink } from './message-links'

/** How something the assistant asked of the window ended. */
export const did = (says: string): WindowDid => ({ done: true, says })
export const not = (says: string): WindowDid => ({ done: false, says })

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
