import { ref, watch, type Ref } from 'vue'

/** The main process's saved choice: whether the Dock, taskbar and badge say when something needs you. */
export interface AttentionPreferenceBridge {
  read(): Promise<boolean>
  write(signals: boolean): Promise<boolean>
}

/** Where earlier builds kept the choice, in the window. Retired by 731: main is the one home. */
const WINDOW_KEY = 'brobot2.attentionSignals'

let shared: Ref<boolean> | null = null
let wired = false

function savedHere(): string | null {
  try {
    return globalThis.localStorage?.getItem(WINDOW_KEY) ?? null
  } catch {
    return null
  }
}

function forgetSavedHere(): void {
  try {
    globalThis.localStorage?.removeItem?.(WINDOW_KEY)
  } catch {
    // Storage can refuse; the key is then read once more and carried across again, harmlessly.
  }
}

/**
 * The attention-signals switch Settings shows. ⚑ Main keeps the choice, so it holds with no window
 * open; this is a view of it. A choice a person made in the window before 731 is carried to main
 * once, only when it was "off", and the window's copy is forgotten.
 */
export function useAttentionSignals(bridge?: AttentionPreferenceBridge): Ref<boolean> {
  shared ??= ref(true)
  const enabled = shared
  if (bridge === undefined || wired) return enabled
  wired = true
  let applying = true
  watch(
    enabled,
    (on) => {
      if (applying) return
      void bridge.write(on).catch((error: unknown) => {
        console.warn('The attention signals choice could not be saved.', error)
      })
    },
    { flush: 'sync' },
  )
  void (async () => {
    if (savedHere() === 'false') await bridge.write(false)
    forgetSavedHere()
    enabled.value = await bridge.read()
  })()
    .catch((error: unknown) =>
      console.warn('The attention signals choice could not be read.', error),
    )
    .finally(() => {
      applying = false
    })
  return enabled
}
