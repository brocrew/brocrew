import type { CallerAgent } from '../../shared/conversation-messages.js'
import { MissingKey, SpeechError, type elevenLabs, NotPlayed, OtherWriting } from './elevenlabs.js'
import type { systemPlayer } from './player.js'
import type { playQueue } from './playQueue.js'
import type { voiceStore } from './state.js'

/** ElevenLabs' own speaking-speed range for a voice (1 is normal). */
export const SPEED = { min: 0.7, max: 1.2 }

/** A first part short enough to be heard soon, and later ones well inside what one request takes. */
const FIRST_PART = 300
const PART = 2000

/** Cuts a text after sentences or lines, and only inside one that is longer than a part. */
export function parts(text: string): string[] {
  const made: string[] = []
  let rest = text.trim()
  while (rest) {
    const most = made.length ? PART : FIRST_PART
    if (rest.length <= most) return [...made, rest]
    const within = rest.slice(0, most)
    const ends = [...within.matchAll(/[.!?…。؟](?=\s)|\n/g)]
    const space = within.lastIndexOf(' ')
    let at = ends.length ? ends.at(-1)!.index + 1 : space > 0 ? space : most
    // Never between the two halves of one character.
    if (/[\uD800-\uDBFF]/.test(rest[at - 1]!)) at--
    made.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  return made
}

export function speechService(
  store: ReturnType<typeof voiceStore>,
  api: ReturnType<typeof elevenLabs>,
  queue: ReturnType<typeof playQueue>,
  player: ReturnType<typeof systemPlayer>,
) {
  const key = () => {
    const saved = store.key()
    if (!saved) throw new MissingKey()
    return saved
  }
  const signalFor = (signal: AbortSignal) => AbortSignal.any([signal, queue.signal])

  /** Makes the speech and puts it in line to be played. */
  async function make(
    voiceId: string,
    text: string,
    signal: AbortSignal,
    { agent, speed, stopped }: { agent?: CallerAgent; speed?: number; stopped?: AbortSignal } = {},
  ) {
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
    const queued = await queue.enqueue(async () => {
      const audio = await api.make(savedKey, voiceId, text, requestSignal, speed)
      requestSignal.throwIfAborted()
      return { audio, intro: missingIntro ? undefined : introduction }
    }, stopped)
    return { ...queued, missingIntro }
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
      // The computer says nothing, without an error, when most letters are of another writing.
      const letters = text.match(/\p{L}/gu)?.length ?? 0
      if ((text.match(/\p{Script=Latin}/gu)?.length ?? 0) * 2 < letters) throw new OtherWriting()
      return queue.enqueue(async () => ({ aloud: text }), stopped, began)
    }
    const savedKey = key()
    const requestSignal = signalFor(stopped)
    const [first, ...rest] = parts(text)
    const make = async (part: string) => {
      const audio = await api.make(savedKey, choice.voiceId, part, requestSignal, choice.speed)
      requestSignal.throwIfAborted()
      return audio
    }
    // One part ahead of the one that plays, so that there is no pause between them.
    let next: Promise<Buffer> | undefined
    const ahead = () => {
      const part = rest.shift()
      next = part === undefined ? undefined : make(part)
      // Its failure is met when its turn comes; a stop before that must not go unhandled.
      next?.catch(() => undefined)
    }
    return queue.enqueue(
      async () => {
        const audio = await make(first)
        return {
          audio,
          more: async () => {
            const part = await next
            if (part) ahead()
            return part
          },
        }
      },
      stopped,
      () => {
        began()
        ahead()
      },
    )
  }

  return {
    read,
    /** Whether any agent has a voice here: somebody already speaks through this plugin. */
    used: () => store.assignments().length > 0,
    check: (signal: AbortSignal) => api.check(key(), signalFor(signal)),
    balance: (signal: AbortSignal) => api.subscription(key(), signalFor(signal)),
    transcribe: async (recording: { path: string; bytes: number }, signal: AbortSignal) =>
      api.transcribe(key(), recording, signalFor(signal)),
    /** The settings page's sample: it answers once the speech is in line, without waiting for it. */
    async preview(voiceId: string, text: string, signal: AbortSignal) {
      const { ahead } = await make(voiceId, text, signal)
      return ahead === 0
        ? 'Playing now.'
        : `Waiting behind ${ahead} ${ahead === 1 ? 'message' : 'messages'}.`
    },
    async list(agent: CallerAgent | undefined, search: string | undefined, signal: AbortSignal) {
      const voices = await api.voices(key(), signalFor(signal), search)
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
      if (speed !== undefined && !(speed >= SPEED.min && speed <= SPEED.max))
        throw new SpeechError(`Speed must be from ${SPEED.min} to ${SPEED.max}.`)
      const requestSignal = signalFor(signal)
      const voices = await api.voices(key(), requestSignal)
      requestSignal.throwIfAborted()
      if (voices.length === 0)
        throw new SpeechError(
          'This ElevenLabs account has no voices. Tell the person to add voices to their ElevenLabs account.',
        )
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
            : `No voice is free. Voice ${voice.name} (${voice.id}) is used by ${refused.sharing.length} other ${refused.sharing.length === 1 ? 'agent' : 'agents'}; choose a voice whose others is ${refused.fewest}, the fewest. The person can add voices to their ElevenLabs account.`,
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
      // Without a key no voice can be found either, so that is said first.
      key()
      const choice = store.choice(agent.slug)
      if (!choice)
        throw new SpeechError(
          `You are ${agent.name} (${agent.slug}). No voice chosen yet. Call list_voices, pick a voice whose labels and description fit you (one no agent uses comes first), then call choose_voice with its id and, if you like, a speed.`,
        )
      const { ahead, outcome, missingIntro } = await make(choice.voiceId, text, signal, {
        agent,
        speed: choice.speed,
        stopped: signal,
      })
      const { introFailed } = await outcome
      return {
        voiceId: choice.voiceId,
        made: 'Speech made by ElevenLabs.',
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
