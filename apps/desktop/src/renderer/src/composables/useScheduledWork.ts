import { shallowRef, type ShallowRef } from 'vue'
import type { ScheduledWorkClient, ScheduledWorkRow } from '../../../shared/scheduled-work-contract'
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
  refresh(): Promise<void>
  cancel(id: string): Promise<boolean>
  dismiss(id: string, dueAt: number): Promise<boolean>
}

interface Holder {
  readonly work: ScheduledWork
  readonly stop: () => void
}

const holders = new Map<ScheduledWorkClient, Holder>()

export function useScheduledWork(): ScheduledWork {
  const client = useClientApi().scheduledWork
  let holder = holders.get(client)
  if (holder === undefined) {
    holder = scheduledWorkOver(client, (text) => useOverlays().notify(text))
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

function scheduledWorkOver(client: ScheduledWorkClient, notify: (text: string) => void): Holder {
  const rows = shallowRef<readonly ScheduledWorkRow[] | null>(null)
  const failed = shallowRef(false)
  /** Occurrences already claimed or being claimed, so one is asked for once. */
  const claimed = new Set<string>()
  let reads = 0

  function claimToasts(list: readonly ScheduledWorkRow[]): void {
    for (const row of list) {
      for (const due of row.reminderOccurrences) {
        if (due.needsToast) claimToast(row, due.dueAt)
      }
    }
  }

  function claimToast(row: ScheduledWorkRow, dueAt: number): void {
    const key = `${row.id}\u0000${String(dueAt)}`
    if (claimed.has(key)) return
    claimed.add(key)
    client.claimScheduledReminderToast({ id: row.id, dueAt }).then(
      (won) => {
        if (won) notify(dueToastWords(row))
      },
      // Unanswered, so the next read may claim it again.
      () => claimed.delete(key),
    )
  }

  // Async so a client that throws as it is called fails the read like one that rejects.
  async function refresh(): Promise<void> {
    const asked = ++reads
    try {
      const list = await client.readScheduledWork()
      if (asked !== reads) return
      rows.value = list
      failed.value = false
      claimToasts(list)
    } catch {
      if (asked === reads) failed.value = true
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
  void refresh()

  return {
    work: {
      rows,
      failed,
      refresh,
      cancel: (id) => settle(() => client.cancelScheduledWork({ id })),
      dismiss: (id, dueAt) => settle(() => client.dismissScheduledReminder({ id, dueAt })),
    },
    stop: () => stop(),
  }
}
