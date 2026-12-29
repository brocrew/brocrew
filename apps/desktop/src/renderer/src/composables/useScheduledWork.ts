import { shallowRef, type ShallowRef } from 'vue'
import type {
  ScheduledOccurrence,
  ScheduledWorkClient,
  ScheduledWorkRow,
} from '../../../shared/scheduled-work-contract'
import { useClientApi } from '../client-provider/injection'
import { useOverlays } from '../lib/overlay-store'
import { dueToastWords } from '../lib/scheduled-list'

/**
 * BroCrew's own reminders and scheduled work, read once for the whole window and again on each
 * change. The rail reads it for its count, so it starts with the window.
 *
 * Each read also claims the toast of every reminder that came due. Only the window whose claim
 * succeeds shows it, and the reminder stays in the list until the person dismisses it.
 */
export interface ScheduledWork {
  /** `null` until the first read answers. */
  readonly rows: ShallowRef<readonly ScheduledWorkRow[] | null>
  /** The last read failed. */
  readonly failed: ShallowRef<boolean>
  refresh(): Promise<boolean>
  cancel(id: string, reason: string): Promise<boolean>
  dismiss(id: string, dueAt: number): Promise<boolean>
}

interface Holder {
  readonly work: ScheduledWork
  readonly stop: () => void
}

const holders = new Map<ScheduledWorkClient, Holder>()

export function useScheduledWork(): ScheduledWork {
  const api = useClientApi()
  const client = api.scheduledWork
  let holder = holders.get(client)
  if (holder === undefined) {
    holder = scheduledWorkOver(
      client,
      (text) => useOverlays().notify(text),
      api.desktop?.claimDesktopReminderToast,
    )
    holders.set(client, holder)
  }
  return holder.work
}

/** Release the subscriptions on test teardown or hot reload. */
export function forgetScheduledWork(): void {
  for (const holder of holders.values()) holder.stop()
  holders.clear()
}

import.meta.hot?.dispose(forgetScheduledWork)

function scheduledWorkOver(
  client: ScheduledWorkClient,
  notify: (text: string) => void,
  claimDesktopToast?: (occurrence: ScheduledOccurrence) => Promise<boolean>,
): Holder {
  const rows = shallowRef<readonly ScheduledWorkRow[] | null>(null)
  const failed = shallowRef(false)
  let reads = 0

  function claimToasts(list: readonly ScheduledWorkRow[]): void {
    for (const row of list) {
      for (const due of row.reminderOccurrences) {
        if (!due.needsToast) continue
        // The claim is atomic, so a window or read that asks again after the winner gets false.
        const occurrence = { id: row.id, dueAt: due.dueAt }
        const claim =
          claimDesktopToast?.(occurrence) ?? client.claimScheduledReminderToast(occurrence)
        claim.then(
          (won) => {
            if (won) notify(dueToastWords(row))
          },
          () => undefined,
        )
      }
    }
  }

  // Async so a client that throws as it is called fails the read like one that rejects.
  async function refresh(): Promise<boolean> {
    const asked = ++reads
    try {
      const list = await client.readScheduledWork()
      if (asked !== reads) return false
      rows.value = list
      failed.value = false
      claimToasts(list)
      return true
    } catch {
      if (asked === reads) failed.value = true
      return false
    }
  }

  async function settle(call: () => Promise<boolean>): Promise<boolean> {
    try {
      return await call()
    } catch {
      return false
    } finally {
      void refresh()
    }
  }

  let stop = (): void => {}
  try {
    stop = client.onScheduledWorkChanged(() => void refresh())
  } catch {
    // A window without the domain still draws the rest of the app.
  }
  const focus = () => void refresh()
  if (claimDesktopToast !== undefined) window.addEventListener('focus', focus)
  void refresh()

  return {
    work: {
      rows,
      failed,
      refresh,
      cancel: (id, reason) =>
        settle(() => client.cancelScheduledWork(reason.trim() === '' ? { id } : { id, reason })),
      dismiss: (id, dueAt) => settle(() => client.dismissScheduledReminder({ id, dueAt })),
    },
    stop: () => {
      stop()
      if (claimDesktopToast !== undefined) window.removeEventListener('focus', focus)
    },
  }
}
