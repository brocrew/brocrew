import { readonly, ref } from 'vue'
import type { PauseAct } from '../../../shared/runtime-ipc'
import { useClientApi } from '../client-provider/injection'
import { readableError } from '../lib/session-record'

/** Whether the person paused every conversation, as main last said; shared by the bar and the strip. */
const paused = ref(false)
export const everyoneIsPaused = readonly(paused)
/** How many presses of Stop now or Emergency stop main is still carrying out. */
const stopping = ref(0)
/** Why the last press failed, until the next one. */
const failed = ref<string | null>(null)

/** The person's pause over every conversation, kept by main. */
export function usePause() {
  const sessions = useClientApi().sessions

  async function read(): Promise<void> {
    try {
      paused.value = await sessions.pause('read')
    } catch (error) {
      failed.value = `${readableError(error)} Try again.`
    }
  }

  async function act(what: Exclude<PauseAct, 'read'>): Promise<void> {
    failed.value = null
    const stops = what === 'stopTurns' || what === 'endProcesses' ? 1 : 0
    stopping.value += stops
    // Main pauses first and answers once every agent has stopped, which takes a while on a server.
    if (what !== 'resume') paused.value = true
    try {
      paused.value = await sessions.pause(what)
    } catch (error) {
      const why = `${readableError(error)} Try again.`
      await read()
      failed.value = why
    } finally {
      stopping.value -= stops
    }
  }

  return { paused, stopping, failed, read, act }
}
