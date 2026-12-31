import type { PluginCard } from '../../src/shared/plugin-settings'
import type { SpeechChoice, SpeechPlugin } from '../../src/shared/speech-choice'

export const HARK: SpeechPlugin = {
  id: 'fictional-hark',
  name: 'Fictional Hark',
  note: 'Your recordings go to a fictional service.',
}
export const LARK: SpeechPlugin = {
  id: 'fictional-lark',
  name: 'Fictional Lark',
  note: 'Texts go to a fictional service, using your credits.',
}
export const JOB_CARDS: readonly PluginCard[] = [
  {
    id: 'fictional-moss',
    name: 'Fictional Moss',
    description: 'Lets agents look after a fictional garden.',
    installed: true,
    state: 'Running',
  },
  { id: HARK.id, name: HARK.name, installed: true, state: 'Running', kinds: ['Speech to text'] },
  {
    id: LARK.id,
    name: LARK.name,
    description: 'Reads aloud, and turns your dictation into text.',
    installed: true,
    state: 'Running',
    kinds: ['Speech to text', 'Read aloud'],
  },
  {
    id: 'fictional-wren',
    name: 'Fictional Wren',
    description: 'Reads aloud on this computer.',
    installed: false,
    state: 'Available',
    kinds: ['Read aloud'],
  },
]
/** Who hears and who speaks on a fictional computer that can do both itself. */
export function speechChoices(hears: SpeechChoice, speaks: SpeechChoice & { decided: boolean }) {
  const over = <S extends SpeechChoice>(state: S) => {
    let changed = (): void => {}
    const client = {
      read: async () => state,
      choose: async (id: string | null) =>
        (state = {
          ...state,
          chosen: state.plugins?.find((one) => one.id === id) ?? null,
          decided: true,
        }),
      onChanged: (listener: () => void) => {
        changed = listener
        return () => {}
      },
    }
    return { client, turnsTo: (next: S) => ((state = next), changed()) }
  }
  const hearing = over(hears),
    speaking = over(speaks)
  window.api = {
    ...window.api,
    voice: { ...window.api?.voice, supported: true },
    dictation: { ...window.api?.dictation, ...hearing.client },
    speaking: { ...window.api?.speaking, ...speaking.client },
  }
  return { hearing, speaking }
}
