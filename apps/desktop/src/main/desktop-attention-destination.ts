import type { DesktopAttentionTarget } from '../shared/desktop-attention'
import {
  desktopRequestIsCurrent,
  desktopRequestQueueIsCurrent,
} from '../shared/desktop-attention-queue'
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
  const first = queue
  if (
    first !== null &&
    targets.some(
      (target) => target.kind !== 'reminder' && !desktopRequestQueueIsCurrent(first, target),
    )
  )
    queue = await host.personsQueue()
  const scheduled = targets.some((target) => target.kind === 'reminder')
    ? host.readScheduledWork()
    : []
  return targets.filter((target) => {
    const { conversation, id } = target
    if (target.kind === 'reminder') {
      return scheduled.some(
        (row) =>
          row.id === id &&
          row.from.conversation === conversation &&
          row.reminderOccurrences.some(({ dueAt }) => dueAt === target.dueAt),
      )
    }
    return queue !== null && desktopRequestIsCurrent(queue, target)
  })
}
