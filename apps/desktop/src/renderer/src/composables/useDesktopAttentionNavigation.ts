import { onMounted, onUnmounted, shallowRef } from 'vue'
import type { ClientDesktopApi } from '../../../shared/client-api'
import type { DesktopAttentionTarget } from '../../../shared/desktop-attention'

export function useDesktopAttentionNavigation(
  desktop: () => ClientDesktopApi,
  open: (target: DesktopAttentionTarget) => void | Promise<void>,
) {
  const destination = shallowRef<DesktopAttentionTarget | null>(null)
  let stop: (() => void) | undefined
  let opened = 0
  onMounted(() => {
    stop = desktop().onDesktopAttention?.((target) => {
      const click = ++opened
      void Promise.resolve(open(target)).then(
        () => {
          if (click === opened) destination.value = target
        },
        () => undefined,
      )
    })
  })
  onUnmounted(() => {
    opened++
    stop?.()
  })
  return destination
}
