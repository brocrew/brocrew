import { writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Logger } from '../logger.js'
import { NotPlayed, SpeechError } from './errors.js'
import type { systemPlayer } from './player.js'

/** Speech to play, made of one part or more, or words for the computer's own voice. */
export type Message =
  | {
      /** The first part, when it was made while the message waited in line. */
      audio?: Buffer
      intro?: string
      /** The next part, or none. A long text comes in parts, one place in line. */
      more?: () => Promise<Buffer | undefined>
    }
  | { aloud: string }
/** Who makes the sound, and what kind it is. */
export interface SoundMaker {
  /** The plugin's name, as agents read it. */
  name: string
  /** The kind of file it makes, such as `mp3`. */
  kind: string
  /** How long a sound lasts. */
  seconds: (audio: Buffer) => number
}
/** How a message that was played to its end went. */
export interface Played {
  introFailed: boolean
}
interface Slot {
  message?: Message
  /** Aborted when the call that asked for the message is stopped. */
  stopped: AbortSignal
  /** Told when its sound begins. */
  began?: () => void
  done: (outcome: Played) => void
  failed: (error: SpeechError) => void
}

const CALL_STOPPED = 'the call was stopped.'

/** The time a system player or voice may take to start and end, beside the sound itself. */
const SPARE_MS = 30_000
/** Slower than any built-in voice reads. */
const INTRO_MS_PER_CHARACTER = 200

export function playQueue(
  home: string,
  player: ReturnType<typeof systemPlayer>,
  logger: Logger,
  { name, kind, seconds }: SoundMaker,
  spareMs = SPARE_MS,
) {
  const CLOSED = `the ${name} plugin was stopped (BroCrew closed, or the plugin was restarted, updated or turned off).`
  const pending: Slot[] = []
  const shutdown = new AbortController()
  const signal = shutdown.signal
  const file = join(home, `playing.${kind}`)
  let playing: Promise<void> | undefined

  async function play({ stopped, began }: Slot, message: Message): Promise<Played> {
    const stop = AbortSignal.any([signal, stopped])
    const why = () => (signal.aborted ? CLOSED : CALL_STOPPED)
    /** The computer's own voice; false when it failed. A stop throws. */
    async function say(words: string) {
      const limit = AbortSignal.timeout(spareMs + words.length * INTRO_MS_PER_CHARACTER)
      let failed = false
      try {
        await player.intro(words, AbortSignal.any([stop, limit]))
        limit.throwIfAborted()
      } catch {
        failed = true
      }
      if (stop.aborted) throw new SpeechError(`Not played to the end: ${why()}`)
      return !failed
    }
    if ('aloud' in message) {
      began?.()
      if (await say(message.aloud)) return { introFailed: false }
      logger.warn('The built-in voice failed.')
      throw new NotPlayed('Not played: the computer’s built-in voice failed.')
    }
    /** The next part; whatever a stop does to making it, the stop is what is told. */
    async function next(more: (() => Promise<Buffer | undefined>) | undefined, notPlayed: string) {
      const stopped = () => new SpeechError(`${notPlayed}: ${why()}`)
      const part = await more?.().catch((error) => {
        throw stop.aborted ? stopped() : error
      })
      if (stop.aborted) throw stopped()
      return part
    }
    // A first part that was not made while it waited is made now.
    let audio = message.audio ?? (await next(message.more, 'Not played'))
    began?.()
    let introFailed = false
    if (message.intro !== undefined && !(await say(message.intro))) {
      introFailed = true
      logger.warn('Built-in intro failed.')
    }
    if (stop.aborted) throw new SpeechError(`Not played: ${why()}`)
    for (let heard = false; audio; heard = true) {
      await playPart(audio, stop, why, heard)
      audio = await next(message.more, 'Not played to the end')
    }
    return { introFailed }
  }

  /** `heard` says that a part of the message has sounded already. */
  async function playPart(audio: Buffer, stop: AbortSignal, why: () => string, heard: boolean) {
    let limit: AbortSignal | undefined
    try {
      await writeFile(file, audio, { mode: 0o600 })
      // Whole milliseconds: a timeout takes nothing else.
      limit = AbortSignal.timeout(spareMs + Math.ceil(seconds(audio) * 1000))
      await player.play(file, AbortSignal.any([stop, limit]))
      // A player that was told to stop may still end without an error.
      stop.throwIfAborted()
      limit.throwIfAborted()
    } catch {
      if (stop.aborted) throw new SpeechError(`Not played to the end: ${why()}`)
      logger.warn('Speech playback failed.')
      throw new NotPlayed(
        limit?.aborted
          ? `Not played to the end: the computer’s audio player did not finish in time. ${name} made the speech.`
          : `Not played${heard ? ' to the end' : ''}: the computer’s audio player failed. ${name} made the speech.`,
        'The person can check the sound on their computer.',
      )
    } finally {
      await rm(file, { force: true }).catch(() => logger.warn('Played speech was not removed.'))
    }
  }

  function advance() {
    const slot = pending[0]
    const message = slot?.message
    if (playing || !message || signal.aborted) return
    pending.shift()
    playing = play(slot, message)
      .then(slot.done, slot.failed)
      .finally(() => {
        playing = undefined
        advance()
      })
  }

  function drop(slot: Slot, error: SpeechError) {
    const at = pending.indexOf(slot)
    if (at < 0) return
    pending.splice(at, 1)
    slot.failed(error)
    advance()
  }

  return {
    signal,
    /**
     * Holds a place in line while the message is prepared. `outcome` settles when the message has
     * been played to its end, or says why it was not; aborting `stopped` drops the message.
     */
    async enqueue(
      prepare: () => Promise<Message>,
      stopped = new AbortController().signal,
      began?: () => void,
    ) {
      signal.throwIfAborted()
      const slot = { stopped, began } as Slot
      const outcome = new Promise<Played>((resolve, reject) => {
        slot.done = resolve
        slot.failed = reject
      })
      // Nobody has to wait for it: the settings page does not.
      outcome.catch(() => {})
      pending.push(slot)
      try {
        slot.message = await prepare()
        signal.throwIfAborted()
        stopped.throwIfAborted()
      } catch (error) {
        const closed = signal.aborted || stopped.aborted
        drop(slot, new SpeechError('Not played.'))
        if (closed) throw new SpeechError(`Not played: ${signal.aborted ? CLOSED : CALL_STOPPED}`)
        throw error
      }
      const ahead = pending.indexOf(slot) + Number(playing !== undefined)
      const leave = () => drop(slot, new SpeechError(`Not played: ${CALL_STOPPED}`))
      stopped.addEventListener('abort', leave, { once: true })
      void outcome.finally(() => stopped.removeEventListener('abort', leave)).catch(() => {})
      advance()
      return { ahead, outcome }
    },
    async close() {
      shutdown.abort()
      for (const slot of pending.splice(0)) slot.failed(new SpeechError(`Not played: ${CLOSED}`))
      await playing
      // Whoever waited gets to say so before anything else closes.
      await new Promise((resolve) => setImmediate(resolve))
    },
  }
}
