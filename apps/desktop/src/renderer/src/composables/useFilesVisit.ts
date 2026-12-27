import { onMounted, onScopeDispose, watch } from 'vue'
import { theZoneReadNow } from '../../../shared/local-time'

/** Record visits only while the Files list is displayed in the foreground. */
export function useFilesVisit(isVisible: () => boolean, seen: (leaving?: boolean) => void): void {
  let front = false
  let timer: ReturnType<typeof setInterval> | undefined
  const check = () => {
    if (front && isVisible() && document.visibilityState !== 'hidden') seen()
  }
  const focus = () => {
    front = true
    check()
  }
  const blur = () => {
    if (front && isVisible()) seen(true)
    front = false
  }
  const visibility = () => {
    if (document.visibilityState === 'hidden') blur()
    else if (document.hasFocus()) focus()
  }
  onMounted(() => {
    front = document.hasFocus()
    window.addEventListener('focus', focus)
    window.addEventListener('blur', blur)
    window.addEventListener('pagehide', blur)
    document.addEventListener('visibilitychange', visibility)
    // A suspended window can wake in a different calendar day without a focus event.
    timer = setInterval(check, 15_000)
    check()
  })
  watch(isVisible, (visible, before) => {
    if (visible) check()
    else if (front && before) seen(true)
  })
  watch(theZoneReadNow, check)
  onScopeDispose(() => {
    blur()
    clearInterval(timer)
    window.removeEventListener('focus', focus)
    window.removeEventListener('blur', blur)
    window.removeEventListener('pagehide', blur)
    document.removeEventListener('visibilitychange', visibility)
  })
}
