import type { DesktopAttentionTarget } from '../shared/desktop-attention'
import type { PersonsPart } from '../shared/persons-published'
import type { RuntimeHost } from './runtime/runtime-host'

type AttentionRead = Pick<RuntimeHost, 'personsQueue' | 'readScheduledWork'>

/** A notification can outlive the snapshot that created it. Check the current lists on click. */
export async function findDesktopAttentionDestinations(
  host: AttentionRead,
  targets: readonly DesktopAttentionTarget[],
): Promise<readonly DesktopAttentionTarget[]> {
  let queue = targets.some((target) => target.kind !== 'reminder')
    ? await host.personsQueue()
    : null
  if (
    queue !== null &&
    !('refused' in queue) &&
    targets.some((target) => {
      const part = queuePart(target)
      return (
        part !== null &&
        queue !== null &&
        !('refused' in queue) &&
        queue.published.covers[part].behind
      )
    })
  )
    queue = await host.personsQueue()
  const scheduled = targets.some((target) => target.kind === 'reminder')
    ? host.readScheduledWork()
    : []
  return targets.filter((target) => {
    const { kind, conversation, id } = target
    if (target.kind === 'reminder') {
      return scheduled.some(
        (row) =>
          row.id === id &&
          row.from.conversation === conversation &&
          row.reminderOccurrences.some(({ dueAt }) => dueAt === target.dueAt),
      )
    }
    if (queue === null || 'refused' in queue) return false
    const part = queuePart(target)
    if (part !== null && queue.published.covers[part].behind) return false
    if (kind === 'server')
      return queue.mcpServerRequests?.rows.some(
        ({ conversation: from, requested }) => from === conversation && requested.requestId === id,
      )
    if (kind === 'instruction')
      return queue.instructionAsks?.rows.some(
        ({ conversation: from, asked }) => from === conversation && asked.askId === id,
      )
    const routed = kind === 'approval' ? queue.decisions : queue.questions
    return (
      routed?.rows.some(
        ({ request }) => request.askedBy === conversation && request.requestId === id,
      ) ||
      queue.pendingCards?.some(
        ({ sessionId, asked, routed }) => sessionId === conversation && asked.id === id && !routed,
      )
    )
  })
}

function queuePart(target: DesktopAttentionTarget): PersonsPart | null {
  switch (target.kind) {
    case 'reminder':
      return null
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
