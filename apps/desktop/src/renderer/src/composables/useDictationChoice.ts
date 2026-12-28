import { onMounted, onUnmounted, ref, type Ref } from 'vue'
import type { DictationClient, DictationState } from '../../../shared/dictation'

/** What was last said: the next message box begins with it, rather than without a microphone. */
let last: DictationState = { chosen: null, plugins: null }

/**
 * What turns speech into text, as main last said: read when a surface that shows it appears, and
 * when a person chooses in any window.
 */
export function useDictationChoice(client: DictationClient | undefined): {
  readonly state: Ref<DictationState>
  read(): Promise<void>
  choose(plugin: string | null): Promise<void>
} {
  const state = ref<DictationState>(last)
  let asked = 0
  let latest = Promise.resolve()
  /** The last answer asked for counts, whichever comes last; whoever asked before waits for it too. */
  function answer(ask: () => Promise<DictationState>): Promise<void> {
    const mine = ++asked
    latest = (async () => {
      try {
        const said = await ask()
        if (mine === asked) state.value = last = said
      } catch (error) {
        console.warn('What turns speech into text is not known.', error)
      }
      if (mine !== asked) await latest
    })()
    return latest
  }
  const read = async (): Promise<void> => {
    if (client) await answer(() => client.read())
  }
  let stop: (() => void) | undefined
  onMounted(() => {
    stop = client?.onChanged(() => void read())
    void read()
  })
  onUnmounted(() => stop?.())
  return {
    state,
    read,
    choose: async (plugin) => {
      if (client) await answer(() => client.choose(plugin))
    },
  }
}
