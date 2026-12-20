import type { CallerAgent } from '../../shared/conversation-messages.js'
import { SpeechError, type elevenLabs } from './elevenlabs.js'
import type { systemPlayer } from './player.js'
import type { playQueue } from './playQueue.js'
import type { voiceStore } from './state.js'

export function speechService(
  store: ReturnType<typeof voiceStore>,
  api: ReturnType<typeof elevenLabs>,
  queue: ReturnType<typeof playQueue>,
  player: ReturnType<typeof systemPlayer>,
) {
  const key = () => {
    const saved = store.key()
    if (!saved) throw new SpeechError('Set the ElevenLabs key in Settings → Plugins → ElevenLabs.')
    return saved
  }
  const signalFor = (signal: AbortSignal) => AbortSignal.any([signal, queue.signal])

  async function speak(voiceId: string, text: string, signal: AbortSignal, agent?: CallerAgent) {
    const savedKey = key()
    const settings = store.intro()
    const introduction =
      agent && settings.enabled
        ? settings.template.replace(/\{agent-(name|slug)\}/g, (_, field) =>
            field === 'name' ? agent.name : agent.slug,
          )
        : undefined
    const missingIntro = introduction !== undefined && !player.introAvailable()
    const requestSignal = signalFor(signal)
    const ahead = await queue.enqueue(async () => {
      const audio = await api.make(savedKey, voiceId, text, requestSignal)
      requestSignal.throwIfAborted()
      return { audio, intro: missingIntro ? undefined : introduction }
    })
    const playback =
      ahead === 0
        ? 'Playing now.'
        : `Waiting behind ${ahead} ${ahead === 1 ? 'message' : 'messages'}.`
    return {
      voiceId,
      made: 'Speech made by ElevenLabs.',
      playback,
      ...(missingIntro && {
        intro: 'Intro not played. The built-in speech command is unavailable.',
      }),
    }
  }

  return {
    check: (signal: AbortSignal) => api.check(key(), signalFor(signal)),
    preview: (voiceId: string, text: string, signal: AbortSignal) => speak(voiceId, text, signal),
    async list(search: string | undefined, signal: AbortSignal) {
      const voices = await api.voices(key(), signalFor(signal), search)
      return voices.map((voice) => {
        const takenBy = store.owner(voice.id)
        return { ...voice, ...(takenBy ? { status: 'taken', takenBy } : { status: 'free' }) }
      })
    },
    async choose(agent: CallerAgent, voiceId: string, signal: AbortSignal) {
      const requestSignal = signalFor(signal)
      const voices = await api.voices(key(), requestSignal)
      requestSignal.throwIfAborted()
      const voice = voices.find((entry) => entry.id === voiceId)
      if (!voice)
        throw new SpeechError('That voice is unavailable. Call list_voices to find a free voice.')
      const taken = store.choose(agent, voiceId)
      if (taken)
        throw new SpeechError(
          `Voice ${voice.name} (${voice.id}) is taken by ${taken.name} (${taken.slug}).`,
        )
      return { voiceId, name: voice.name }
    },
    speak(agent: CallerAgent, text: string, signal: AbortSignal) {
      const choice = store.choice(agent.slug)
      if (!choice)
        throw new SpeechError(
          `You are ${agent.name} (${agent.slug}). No voice chosen yet. Call list_voices, pick a free voice whose labels and description fit you, then call choose_voice with its id.`,
        )
      return speak(choice.voiceId, text, signal, agent)
    },
  }
}
