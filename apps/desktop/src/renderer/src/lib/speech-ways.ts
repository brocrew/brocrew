import type { SpeechChoice, SpeechPlugin } from '../../../shared/speech-choice'
import { platformHere } from './this-computer'

/** A way to do it: a plugin, or this computer's own, which has no id. */
export type SpeechWay = Omit<SpeechPlugin, 'id'> & { readonly id: string | null }

export function ownVoice(): SpeechWay {
  const onAMac = /mac/i.test(platformHere())
  return {
    id: null,
    name: onAMac ? 'This Mac' : 'This PC',
    note: `${onAMac ? 'Your Mac’s' : 'Windows’'} own voice, for Read aloud only. Agents can’t speak.`,
  }
}
export const OWN_DICTATION: SpeechWay = {
  id: null,
  name: 'This Mac',
  note: 'Speech becomes text on this Mac.',
}

/** What there is to choose from: the chosen one stays while the plugins have not answered. */
export const waysOf = (
  { chosen, plugins }: SpeechChoice,
  own: SpeechWay | null,
): readonly SpeechWay[] => [...(own ? [own] : []), ...(plugins ?? (chosen ? [chosen] : []))]
