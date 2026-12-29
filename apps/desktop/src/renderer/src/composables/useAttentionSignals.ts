import { computed, ref, type Ref } from 'vue'

/** The main process's saved choice: whether the Dock, taskbar and badge say when something needs you. */
export interface AttentionPreferenceBridge {
  read(): Promise<boolean>
  write(signals: boolean): Promise<boolean>
}

/** Where earlier builds kept the choice, in the window. Retired by 731: main is the one home. */
const WINDOW_KEY = 'brobot2.attentionSignals'

const shown = ref(true)
/** Main, from the time it was first asked what it keeps. */
let main: AttentionPreferenceBridge | undefined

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

/** Saves the choice in main and shows what main kept. The one way it is saved. */
export async function saveAttentionSignals(
  bridge: AttentionPreferenceBridge,
  on: boolean,
): Promise<boolean> {
  shown.value = await bridge.write(on)
  return shown.value
}

// The switch saves as it is set. A watcher would end with the page that happened to make it.
const choice = computed({
  get: () => shown.value,
  set: (on: boolean) => {
    shown.value = on
    if (main === undefined) return
    void saveAttentionSignals(main, on).catch((error: unknown) => {
      console.warn('The attention signals choice could not be saved.', error)
    })
  },
})

/**
 * The attention-signals switch Settings shows. ⚑ Main keeps the choice, so it holds with no window
 * open; this is a view of it. A choice a person made in the window before 731 is carried to main
 * once, only when it was "off", and the window's copy is forgotten.
 */
export function useAttentionSignals(bridge?: AttentionPreferenceBridge): Ref<boolean> {
  if (bridge === undefined || main !== undefined) return choice
  main = bridge
  void (async () => {
    if (savedHere() === 'false') await bridge.write(false)
    forgetSavedHere()
    shown.value = await bridge.read()
  })().catch((error: unknown) =>
    console.warn('The attention signals choice could not be read.', error),
  )
  return choice
}
