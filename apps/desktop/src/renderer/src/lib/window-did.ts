import { nextTick } from 'vue'
import type { WindowDid } from '../../../shared/asked-of-window'
import { parseLinkTarget } from '../../../shared/link-resolution'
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
