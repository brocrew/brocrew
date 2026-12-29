import type { CallerAgent } from '../conversation-messages.js'
import type { agentVoices } from './agent-voices.js'
import { NotPlayed, SpeechError } from './errors.js'
import type { Message, SoundMaker, playQueue } from './play-queue.js'
import type { systemPlayer } from './player.js'

export interface Voice {
  id: string
  name: string
  /** What describes the voice, for example its gender, accent or age. */
  labels: Record<string, string>
  description?: string
}
/** What a plugin that speaks brings of its own: its voices, and how it turns text into sound. */
export interface VoiceMaker extends SoundMaker {
  /** Throws when it can't speak at all, for example without a key. */
  open(): {
    voices: (signal: AbortSignal, search?: string) => Promise<Voice[]>
    make: (voiceId: string, text: string, signal: AbortSignal, speed?: number) => Promise<Buffer>
  }
  /** Cuts what an agent says, and what is read to the person, into the parts it is made in. */
  parts: Record<'message' | 'reading', (text: string) => Iterable<string>>
  /** Makes the first part while a message still waits in line, so that it follows at once. */
  early: boolean
  /** The speaking speeds it offers, if any; 1 is normal. */
  speed?: { min: number; max: number }
  /** What the person can do when there is no voice at all, and when none is free. */
  noVoices: string
  moreVoices?: string
}

export function speechService(
  store: ReturnType<typeof agentVoices>,
  maker: VoiceMaker,
  queue: ReturnType<typeof playQueue>,
  player: ReturnType<typeof systemPlayer>,
) {
  const signalFor = (signal: AbortSignal) => AbortSignal.any([signal, queue.signal])

  /** Makes a text part by part and puts it in line, one part ahead of the one that plays. */
  async function line(
    parts: Iterable<string>,
    make: (part: string) => Promise<Buffer>,
    {
      intro,
      early = maker.early,
      stopped,
      began,
    }: { intro?: string; early?: boolean; stopped?: AbortSignal; began?: () => void } = {},
  ) {
    const rest = parts[Symbol.iterator]()
    let next: Promise<Buffer> | undefined
    const start = () => {
      const { value: part, done } = rest.next()
      next = done ? undefined : make(part)
      // Its failure is met when its turn comes; a stop before that must not go unhandled.
      next?.catch(() => undefined)
    }
    const more = async () => {
      if (!next) start()
      const part = await next
      if (part) start()
      return part
    }
    async function prepare(): Promise<Message> {
      if (!early) return { intro, more }
      start()
      return { audio: await next, intro, more }
    }
    return queue.enqueue(prepare, stopped, () => {
      began?.()
      // Nothing beyond the first part is made before the message begins.
      if (early) start()
    })
  }

  /**
   * Reads a text to the person in the voice of the agent who wrote it, or in the computer's own when
   * that agent has none. It answers once the reading is in line; `outcome` settles when it has been
   * heard to the end. Nothing further is made once `stopped` is aborted.
   */
  async function read(agent: CallerAgent, text: string, stopped: AbortSignal, began: () => void) {
    const choice = store.choice(agent.slug)
    if (!choice) {
      if (!player.introAvailable()) throw new NotPlayed('There is no built-in voice.')
      return queue.enqueue(async () => ({ aloud: text }), stopped, began)
    }
    const { make } = maker.open()
    const signal = signalFor(stopped)
    return line(
      maker.parts.reading(text),
      (part) => make(choice.voiceId, part, signal, choice.speed),
      { stopped, began },
    )
  }

  return {
    read,
    /** Whether any agent has a voice here: somebody already speaks through this plugin. */
    used: () => store.assignments().length > 0,
    /** The settings page's sample: it answers once the speech is in line, without waiting for it. */
    async preview(voiceId: string, text: string, signal: AbortSignal) {
      const { make } = maker.open()
      let until = signalFor(signal)
      const makePart = async (part: string) => {
        const audio = await make(voiceId, part, until)
        // The page's request ends with its answer; what sounds after that goes on.
        until = queue.signal
        return audio
      }
      const { ahead } = await line(maker.parts.message(text), makePart, { early: true })
      return ahead === 0
        ? 'Playing now.'
        : `Waiting behind ${ahead} ${ahead === 1 ? 'message' : 'messages'}.`
    },
    async list(agent: CallerAgent | undefined, search: string | undefined, signal: AbortSignal) {
      const voices = await maker.open().voices(signalFor(signal), search)
      return voices.map((voice) => {
        const usedBy = store.users(voice.id)
        // `others` leaves out the asking agent, as choose_voice does when it counts.
        return {
          ...voice,
          agents: usedBy.length,
          others: usedBy.filter(({ slug }) => slug !== agent?.slug).length,
          usedBy,
        }
      })
    },
    async choose(
      agent: CallerAgent,
      voiceId: string,
      speed: number | undefined,
      signal: AbortSignal,
    ) {
      const range = maker.speed
      if (speed !== undefined && !(range && speed >= range.min && speed <= range.max))
        throw new SpeechError(
          range
            ? `Speed must be from ${range.min} to ${range.max}.`
            : 'These voices have no choice of speed.',
        )
      const requestSignal = signalFor(signal)
      const voices = await maker.open().voices(requestSignal)
      requestSignal.throwIfAborted()
      if (voices.length === 0) throw new SpeechError(maker.noVoices)
      const voice = voices.find((entry) => entry.id === voiceId)
      if (!voice)
        throw new SpeechError('That voice is unavailable. Call list_voices to find a voice.')
      const refused = store.choose(
        agent,
        voiceId,
        voices.map(({ id }) => id),
        speed,
      )
      if (refused) {
        const using = refused.sharing.map(({ name, slug }) => `${name} (${slug})`).join(', ')
        throw new SpeechError(
          refused.fewest === 0
            ? `Voice ${voice.name} (${voice.id}) is already used by ${using}. A voice no agent uses comes first: call list_voices and choose one whose others is 0.`
            : `No voice is free. Voice ${voice.name} (${voice.id}) is used by ${refused.sharing.length} other ${refused.sharing.length === 1 ? 'agent' : 'agents'}; choose a voice whose others is ${refused.fewest}, the fewest.${maker.moreVoices ? ` ${maker.moreVoices}` : ''}`,
        )
      }
      const saved = store.choice(agent.slug)
      const sharedWith = store.users(voiceId, agent.slug).length
      return {
        voiceId,
        name: voice.name,
        ...(saved?.speed !== undefined && { speed: saved.speed }),
        ...(sharedWith > 0 && { sharedWithAgents: sharedWith }),
      }
    },
    /**
     * Answers only when the message has been played to its end, or throws why it was not, so an
     * agent can tell the person the truth without asking again. A stopped call drops the message.
     */
    async speak(agent: CallerAgent, text: string, signal: AbortSignal) {
      if (!text.trim()) throw new SpeechError('Not played: the text is empty.')
      // What keeps it from speaking keeps it from listing voices too, so that is said first.
      const { make } = maker.open()
      const choice = store.choice(agent.slug)
      if (!choice)
        throw new SpeechError(
          `You are ${agent.name} (${agent.slug}). No voice chosen yet. Call list_voices, pick a voice whose labels and description fit you (one no agent uses comes first), then call choose_voice with its id${maker.speed ? ' and, if you like, a speed' : ''}.`,
        )
      const { enabled, template } = store.intro()
      const introduction = enabled
        ? template.replace(/\{agent-(name|slug)\}/g, (_, field) =>
            field === 'name' ? agent.name : agent.slug,
          )
        : undefined
      const missingIntro = introduction !== undefined && !player.introAvailable()
      const requestSignal = signalFor(signal)
      let begun = false
      const { ahead, outcome } = await line(
        maker.parts.message(text),
        async (part) => {
          try {
            return await make(choice.voiceId, part, requestSignal, choice.speed)
          } catch (error) {
            if (begun && error instanceof SpeechError)
              throw new SpeechError(`Not played to the end: ${error.message}`, error.next)
            throw error
          }
        },
        {
          intro: missingIntro ? undefined : introduction,
          stopped: signal,
          began: () => (begun = true),
        },
      )
      const { introFailed } = await outcome
      return {
        voiceId: choice.voiceId,
        made: `Speech made by ${maker.name}.`,
        playback: 'Played to the end on the person’s computer.',
        ...(ahead > 0 && {
          waited: `It waited behind ${ahead} ${ahead === 1 ? 'message' : 'messages'} first.`,
        }),
        ...(missingIntro && {
          intro: 'Intro not played. The built-in speech command is unavailable.',
        }),
        ...(introFailed && { intro: 'Intro not played. The built-in voice failed.' }),
      }
    },
  }
}
