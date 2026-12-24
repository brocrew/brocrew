import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import type { WorkReconciler } from '../../src/main/runtime/work-reconciliation'

/** One look at a conversation's open work, with what it tells the giver delivered. */
export async function reconcile(host: RuntimeHost, holder: string, giver: string) {
  const lane = host as unknown as {
    workReconciler: WorkReconciler
    deliveryAndWindow: {
      afterWhatArrivedFirst<T>(owner: string, deliver: () => Promise<T>): Promise<T>
    }
  }
  await lane.workReconciler.run(new Set([holder]))
  await lane.deliveryAndWindow.afterWhatArrivedFirst(giver, async () => undefined)
}
