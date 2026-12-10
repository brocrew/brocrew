import { inject, type InjectionKey } from 'vue'
import type { TranscriptTarget } from '../../../shared/transcript-target'

export const cardJump: InjectionKey<{
  go: (sessionId: string, target: TranscriptTarget) => Promise<void>
  loading: (sessionId: string, target: TranscriptTarget) => boolean
  atDestination: (sessionId: string) => TranscriptTarget['kind'] | undefined
  cancel: () => void
}> = Symbol('cardJump')

export const cardLoadingWords = { question: 'Loading question…', brief: 'Loading brief…' }

export const useCardJump = () => inject(cardJump, null)
