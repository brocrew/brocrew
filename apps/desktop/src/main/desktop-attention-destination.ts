import type { DesktopAttentionTarget } from '../shared/desktop-attention'
import type { RuntimeHost } from './runtime/runtime-host'

type AttentionRead = Pick<RuntimeHost, 'personsQueue' | 'readScheduledWork'>

/** A notification can outlive the snapshot that created it. Check the current lists on click. */
export async function findDesktopAttentionDestination(
  host: AttentionRead,
  targets: readonly DesktopAttentionTarget[],
): Promise<DesktopAttentionTarget | undefined> {
  const queue = targets.some((target) => target.kind !== 'reminder')
    ? await host.personsQueue()
    : null
  const scheduled = targets.some((target) => target.kind === 'reminder')
    ? host.readScheduledWork()
    : []
  return targets.find((target) => {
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
