import type { DesktopAttentionTarget } from './desktop-attention'
import type { PersonsPart, PersonsQueueAnswer } from './persons-published'

function queuePart(target: DesktopAttentionTarget): PersonsPart {
  switch (target.kind) {
    case 'approval':
      return 'decisions'
    case 'server':
      return 'mcpServerRequests'
    case 'instruction':
      return 'instructionAsks'
    default:
      return 'questions'
  }
}

export function desktopRequestQueueIsCurrent(
  queue: PersonsQueueAnswer,
  target: DesktopAttentionTarget,
): boolean {
  if ('refused' in queue || target.kind === 'reminder') return false
  const part = queuePart(target)
  const { complete, behind } = queue.published.covers[part]
  return complete && !behind && queue[part] !== null
}

/** Last displayed rows can be retained on a short read. Only the current answer may route a click. */
export function desktopRequestIsCurrent(
  queue: PersonsQueueAnswer,
  target: DesktopAttentionTarget,
): boolean {
  if ('refused' in queue || !desktopRequestQueueIsCurrent(queue, target)) return false
  const { kind, conversation, id } = target
  if (kind === 'server')
    return (
      queue.mcpServerRequests?.rows.some(
        ({ conversation: from, requested }) => from === conversation && requested.requestId === id,
      ) ?? false
    )
  if (kind === 'instruction')
    return (
      queue.instructionAsks?.rows.some(
        ({ conversation: from, asked }) => from === conversation && asked.askId === id,
      ) ?? false
    )
  const routed = kind === 'approval' ? queue.decisions : queue.questions
  return (
    routed?.rows.some(
      ({ request }) => request.askedBy === conversation && request.requestId === id,
    ) ||
    queue.pendingCards?.some(
      ({ sessionId, asked, routed }) => sessionId === conversation && asked.id === id && !routed,
    ) ||
    false
  )
}
