import { computed, type Ref } from 'vue'
import { HEARS, READS_ALOUD, type PluginCard } from '../../../shared/plugin-settings'
import type { SpeechChoice } from '../../../shared/speech-choice'
import { useClientApi } from '../client-provider/injection'
import { ALL_PLUGINS } from './usePlugins'
import { useDictationChoice, useSpeakingChoice, whoHears } from './useSpeechChoice'

/** The jobs plugins offer here: a filter over their cards, and who does the one shown. */
export function usePluginJobs(cards: Ref<readonly PluginCard[]>, job: Ref<string>) {
  const { composer, desktop } = useClientApi()
  const hearing = useDictationChoice(composer.dictation).state
  const speaking = useSpeakingChoice(desktop.speaking).state
  const choices: Record<string, Ref<SpeechChoice>> = { [HEARS]: hearing, [READS_ALOUD]: speaking }
  /**
   * Its card says so, or the choice knows it: cards have no words while the plugin service is away,
   * and a person must get from a plugin that does not answer to another then.
   */
  const known = (job: string): string[] => {
    const { chosen, plugins } = choices[job]!.value
    return (plugins ?? (chosen ? [chosen] : [])).map(({ id }) => id)
  }
  const offers = ({ id, kinds }: PluginCard, one: string): boolean =>
    !!kinds?.includes(one) || known(one).includes(id)
  /** The one shown stays, also when its last plugin goes. */
  const jobs = computed(() => {
    const offered = Object.keys(choices).filter(
      (one) =>
        one === job.value || known(one).length > 0 || cards.value.some((card) => offers(card, one)),
    )
    return offered.length ? [ALL_PLUGINS, ...offered] : []
  })
  const ofJob = (card: PluginCard): boolean => job.value === ALL_PLUGINS || offers(card, job.value)
  /** Who hears is chosen where one speaks, so here it is only said. */
  const whoHearsNow = computed(() => {
    const { inUse, choices } = whoHears(hearing.value, !!composer.voice?.supported)
    const where = 'in a conversation, at the microphone.'
    if (!inUse) return `Nothing chosen yet.${choices.length ? ` Choose ${where}` : ''}`
    return `In use: ${inUse.name}.${choices.length > 1 ? ` Change it ${where}` : ''}`
  })
  return { jobs, ofJob, whoHearsNow }
}
