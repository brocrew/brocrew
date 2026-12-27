import { onMounted, onScopeDispose, watch } from 'vue'
import { theZoneReadNow } from '../../../shared/local-time'

/** Record visits only while the Files list is displayed in the foreground. */
export function useFilesVisit(isVisible: () => boolean, seen: (interacted: boolean) => void): void {
  let front = false
  let timer: ReturnType<typeof setInterval> | undefined
  const check = (interacted: boolean) => {
    if (front && isVisible() && document.visibilityState !== 'hidden') seen(interacted)
  }
  const visit = () => check(true)
  const dayMayHaveChanged = () => check(false)
  const focus = () => {
    front = true
    visit()
  }
  const blur = () => {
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
    window.addEventListener('pointerdown', visit)
    window.addEventListener('keydown', visit)
    document.addEventListener('visibilitychange', visibility)
    // Roll the day after sleep or while open, without counting a timer as a visit.
    timer = setInterval(dayMayHaveChanged, 15_000)
    visit()
  })
  watch(isVisible, visit)
  watch(theZoneReadNow, dayMayHaveChanged)
  onScopeDispose(() => {
    clearInterval(timer)
    window.removeEventListener('focus', focus)
    window.removeEventListener('blur', blur)
    window.removeEventListener('pointerdown', visit)
    window.removeEventListener('keydown', visit)
    document.removeEventListener('visibilitychange', visibility)
  })
}
