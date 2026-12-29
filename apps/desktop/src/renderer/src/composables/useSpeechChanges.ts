import type { WindowDid } from '../../../shared/asked-of-window'
import { sameName } from '../../../shared/runtime-ipc'
import { useClientApi } from '../client-provider/injection'
import { OWN_DICTATION, ownVoice, waysOf, type SpeechWay } from '../lib/speech-ways'
import { did, not } from '../lib/window-did'
import { useDictationChoice, useSpeakingChoice } from './useSpeechChoice'

/** Who speaks, and who writes down what is said, chosen as in Settings and at the microphone. */
export function useSpeechChanges() {
  const { composer, desktop } = useClientApi()
  const speaking = useSpeakingChoice(desktop.speaking)
  const dictation = useDictationChoice(composer.dictation)

  async function choose(
    { state, read, choose: take }: typeof speaking | typeof dictation,
    own: SpeechWay | null,
    target: string,
    does: string,
  ): Promise<WindowDid> {
    await read()
    const ways = waysOf(state.value, own)
    const way = ways.find(({ id, name }) => id === target || sameName(name, target))
    if (way === undefined)
      return not(
        [
          `There is no ${target} to choose.`,
          ways.length ? `There are: ${ways.map(({ name }) => name).join(', ')}.` : '',
          state.value.plugins === null
            ? 'The plugins have not answered yet. Try again in a moment.'
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      )
    await take(way.id)
    const now = state.value
    return (now.chosen?.id ?? null) === way.id && !('decided' in now && !now.decided)
      ? did(`${way.name} ${does} now. ${way.note}`)
      : not(`${way.name} was not taken.`)
  }

  return {
    'choose-who-speaks': async ({ target }: { target: string }) =>
      desktop.speaking
        ? choose(speaking, ownVoice(), target, 'speaks')
        : not('Who speaks can’t be chosen on this computer.'),
    'choose-who-writes-down': async ({ target }: { target: string }) =>
      composer.dictation
        ? choose(
            dictation,
            composer.voice.supported ? OWN_DICTATION : null,
            target,
            'writes down what is said',
          )
        : not('Who writes down what is said can’t be chosen on this computer.'),
  }
}
