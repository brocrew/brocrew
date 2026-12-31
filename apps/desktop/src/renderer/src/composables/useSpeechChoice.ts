import { onMounted, ref, type Ref } from 'vue'
import type { DictationState } from '../../../shared/dictation'
import type { SpeakingState } from '../../../shared/speaking'
import type { SpeechChoice } from '../../../shared/speech-choice'
import { platformHere, thisComputer } from '../lib/this-computer'

interface ChoiceClient<State> {
  read(fresh?: true): Promise<State>
  choose(plugin: string | null): Promise<State>
  onChanged(listener: () => void): () => void
}

/**
 * Who does it on this computer, as main last said, for every surface of this window. Main says when it
 * changes, in any window, and is asked again each time a surface that shows it appears or the person
 * turns to this window: a plugin can change without main knowing of it, and another BroCrew on this
 * computer changes the choice without telling this one.
 */
function choiceOf<State extends SpeechChoice>(unknown: State) {
  const state = ref(unknown) as Ref<State>
  let asked = 0
  let latest = Promise.resolve()
  let checking: Promise<void> | undefined
  let heard: ChoiceClient<State> | undefined
  /** The last answer asked for counts, whichever comes last; whoever asked before waits for it too. */
  function answer(ask: () => Promise<State>): Promise<void> {
    const mine = ++asked
    latest = (async () => {
      try {
        const said = await ask()
        if (mine === asked) state.value = said
      } catch (error) {
        console.warn('Who does it on this computer is not known.', error)
      }
      if (mine !== asked) await latest
    })()
    return latest
  }
  return (
    client: ChoiceClient<State> | undefined,
  ): {
    readonly state: Ref<State>
    read(fresh?: true): Promise<void>
    choose(plugin: string | null): Promise<void>
  } => {
    const read = async (fresh?: true): Promise<void> => {
      if (!client) return
      if (checking) return checking
      if (!fresh) return answer(() => client.read())
      checking = answer(() => client.read(true)).finally(() => {
        checking = undefined
      })
      return checking
    }
    onMounted(() => {
      if (client !== heard) {
        heard = client
        client?.onChanged(() => void read())
        window.addEventListener('focus', () => {
          if (client === heard) void read()
        })
      }
      void read()
    })
    return {
      state,
      read,
      choose: async (plugin) => {
        if (client) await answer(() => client.choose(plugin))
      },
    }
  }
}

/** What turns speech into text. */
export const useDictationChoice = choiceOf<DictationState>({ chosen: null, plugins: null })
const THIS_MAC = { id: null, name: 'This Mac', note: 'Speech becomes text on this Mac.' }
/** Who does it now, and whom a person can choose; `own`: whether this computer has a way of its own. */
export function whoHears({ chosen, plugins }: DictationState, own: boolean) {
  const known = plugins?.filter((one) => one.unavailable === undefined) ?? null
  return {
    inUse: chosen ?? (own ? THIS_MAC : null),
    /** Null while the plugins are not known. */
    plugins: known,
    pluginsUnavailable: hasUnavailableChoice(chosen, plugins),
    choices: [...(own ? [THIS_MAC] : []), ...(known ?? [])],
  }
}
/** Who reads aloud now, and whom a person can choose. Agents that speak do it through the same one. */
export function whoReads({ chosen, plugins, decided }: SpeakingState) {
  const own = {
    id: null,
    name: thisComputer(),
    note: `${/mac/i.test(platformHere()) ? 'Your Mac’s' : 'Windows’'} own voice, for Read aloud only. Agents can’t speak. In every workspace, the assistant too.`,
  }
  const known = plugins?.filter((one) => one.unavailable === undefined) ?? []
  const discovering = !decided && plugins === null
  return {
    /** Until a person chooses, agents may speak through every plugin that can. */
    inUse: decided || (!discovering && known.length === 0) ? (chosen ?? own) : null,
    discovering,
    choices: [own, ...known],
    unavailable: chosen?.unavailable,
    pluginsUnavailable: hasUnavailableChoice(chosen, plugins),
  }
}
function hasUnavailableChoice(
  chosen: SpeechChoice['chosen'],
  plugins: SpeechChoice['plugins'],
): boolean {
  return (
    (chosen !== null && (plugins === null || chosen.unavailable !== undefined)) ||
    plugins?.some((one) => one.unavailable !== undefined) === true
  )
}
/** Who speaks. */
export const useSpeakingChoice = choiceOf<SpeakingState>({
  chosen: null,
  plugins: null,
  decided: false,
})
