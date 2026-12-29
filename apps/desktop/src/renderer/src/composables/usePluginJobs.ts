import { computed, type Ref } from 'vue'
import { HEARS, READS_ALOUD, type PluginCard } from '../../../shared/plugin-settings'
import type { SpeechChoice } from '../../../shared/speech-choice'
import { useClientApi } from '../client-provider/injection'
import { ALL_PLUGINS } from './usePlugins'
import { useDictationChoice, useSpeakingChoice, whoHears } from './useSpeechChoice'

/** The jobs plugins offer here: a filter over their cards, and who does the one shown. */
export function usePluginJobs(cards: Ref<readonly PluginCard[]>, pressed: Ref<string>) {
  const { composer, desktop } = useClientApi()
  const hearing = useDictationChoice(composer.dictation).state
  const speaking = useSpeakingChoice(desktop.speaking).state
  /** A plugin service from before the words doesn't say them; the choice knows its plugins too. */
  const offers = ({ id, kinds }: PluginCard, job: string, { plugins }: SpeechChoice): boolean =>
    !!kinds?.includes(job) || !!plugins?.some((one) => one.id === id)
  const doing = computed<Record<string, readonly PluginCard[]>>(() => ({
    [HEARS]: cards.value.filter((card) => offers(card, HEARS, hearing.value)),
    [READS_ALOUD]: cards.value.filter((card) => offers(card, READS_ALOUD, speaking.value)),
  }))
  const jobs = computed(() => {
    const offered = Object.entries(doing.value).filter(([, plugins]) => plugins.length > 0)
    return offered.length ? [ALL_PLUGINS, ...offered.map(([one]) => one)] : []
  })
  /** The one shown; its last plugin can leave the list while it is. */
  const job = computed({
    get: () => (jobs.value.includes(pressed.value) ? pressed.value : ALL_PLUGINS),
    set: (one) => (pressed.value = one),
  })
  const ofJob = (card: PluginCard): boolean =>
    job.value === ALL_PLUGINS || !!doing.value[job.value]?.includes(card)
  /** Who hears is chosen where one speaks, so here it is only said. */
  const whoHearsNow = computed(() => {
    const { inUse, choices } = whoHears(hearing.value, !!composer.voice?.supported)
    const where = 'in a conversation, at the microphone.'
    if (!inUse) return `Nothing chosen yet.${choices.length ? ` Choose ${where}` : ''}`
    return `In use: ${inUse.name}.${choices.length > 1 ? ` Change it ${where}` : ''}`
  })
  return { jobs, job, ofJob, whoHearsNow }
}
