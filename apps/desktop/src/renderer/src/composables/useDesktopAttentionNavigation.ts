import { onMounted, onUnmounted, shallowRef } from 'vue'
import type { ClientDesktopApi } from '../../../shared/client-api'
import type { DesktopAttentionTarget } from '../../../shared/desktop-attention'

export function useDesktopAttentionNavigation(
  desktop: () => ClientDesktopApi,
  open: (target: DesktopAttentionTarget) => void | Promise<void>,
) {
  const destination = shallowRef<readonly DesktopAttentionTarget[]>([])
  let stop: (() => void) | undefined
  let opened = 0

  function go(targets: readonly DesktopAttentionTarget[]): void {
    const first = targets[0]
    const click = ++opened
    destination.value = []
    if (first === undefined) return
    void Promise.resolve(open(first)).then(
      () => {
        if (click === opened) destination.value = targets
      },
      () => undefined,
    )
  }

  onMounted(() => {
    stop = desktop().onDesktopAttention?.(go)
  })
  onUnmounted(() => {
    opened++
    stop?.()
  })
  return {
    nativeDestination: destination,
    finishNativeDestination: () => go([]),
    nextNativeDestination: (reminders: boolean) =>
      go(destination.value.filter((target) => (target.kind === 'reminder') !== reminders)),
  }
}
