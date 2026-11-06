import type { PluginLifecycleController } from '../../src/main/plugins/lifecycle/controller'
import type { LifecycleWorkspace } from '../../src/main/plugins/lifecycle/types'

export function admissionWaiter(receiptSubscriptions: Set<() => void>) {
  return async function accepted(
    controller: PluginLifecycleController,
    handle: LifecycleWorkspace,
    id: string,
    installId: string,
  ) {
    const workspaceId = controller.hostWorkspace(handle)
    let resolve!: () => void, reject!: (error: unknown) => void
    const ready = new Promise<void>((yes, no) => {
      resolve = yes
      reject = no
    })
    const check = () => {
      try {
        if (controller.admitted(handle, id, installId)) resolve()
      } catch (error) {
        reject(error)
      }
    }
    const stop = controller.onHostChanged((changed) => {
      if (changed === workspaceId) check()
    })
    receiptSubscriptions.add(stop)
    try {
      check()
      await ready
    } finally {
      receiptSubscriptions.delete(stop)
      stop()
    }
  }
}
