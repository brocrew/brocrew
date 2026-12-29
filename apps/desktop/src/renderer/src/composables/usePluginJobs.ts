import { computed, ref, type Ref } from 'vue'
import { HEARS, READS_ALOUD, type PluginCard } from '../../../shared/plugin-settings'
import type { SpeechChoice } from '../../../shared/speech-choice'
import { useClientApi } from '../client-provider/injection'
import { thisComputer } from '../lib/this-computer'
import { useDictationChoice, useSpeakingChoice, whoHears } from './useSpeechChoice'

/** The filter over the cards that leaves out none. */
const ALL_PLUGINS = 'All'

/** The jobs plugins offer here: a filter over their cards, and who does the one shown. */
export function usePluginJobs(cards: Ref<readonly PluginCard[]>) {
  /** The job whose plugins a person asked for, or all. */
  const job = ref(ALL_PLUGINS)
  const { composer, desktop } = useClientApi()
  const hearing = useDictationChoice(composer.dictation).state
  const speaking = useSpeakingChoice(desktop.speaking).state
  const choices: Record<string, Ref<SpeechChoice>> = { [HEARS]: hearing, [READS_ALOUD]: speaking }
  /**
   * Its card says so, or the choice knows it: cards have no words while the plugin service is away
   * or the plugin is updated.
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
  /** Who does the job shown. It is chosen elsewhere, so here it is only said. */
  const whoDoesIt = computed(() => {
    if (job.value === HEARS) {
      const { inUse, choices } = whoHears(hearing.value, !!composer.voice?.supported)
      return said(inUse?.name, choices.length, 'in a conversation, at the microphone')
    }
    if (job.value !== READS_ALOUD) return null
    const { chosen, plugins, decided } = speaking.value
    const offered = plugins?.length ?? (chosen ? 1 : 0)
    // Until a person chooses, agents may speak through every plugin that can.
    const own = decided || offered === 0 ? thisComputer() : undefined
    return said(chosen?.name ?? own, 1 + offered, 'in Settings, under General')
  })
  return { job, jobs, ofJob, whoDoesIt }
}

function said(inUse: string | undefined, choices: number, where: string): string {
  if (inUse === undefined) return `Nothing chosen yet.${choices ? ` Choose ${where}.` : ''}`
  return `In use: ${inUse}.${choices > 1 ? ` Change it ${where}.` : ''}`
}
