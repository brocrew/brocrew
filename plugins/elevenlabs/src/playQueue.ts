import { writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Logger } from '../../shared/logger.js'
import type { systemPlayer } from './player.js'

interface Message {
  audio: Buffer
  intro?: string
}
interface Slot {
  message?: Message
}

export function playQueue(home: string, player: ReturnType<typeof systemPlayer>, logger: Logger) {
  const pending: Slot[] = []
  const shutdown = new AbortController()
  const signal = shutdown.signal
  const file = join(home, 'playing.mp3')
  let playing: Promise<void> | undefined

  async function play({ audio, intro }: Message) {
    if (intro !== undefined) {
      try {
        await player.intro(intro, signal)
      } catch {
        if (!signal.aborted) logger.warn('Built-in intro failed.')
      }
    }
    signal.throwIfAborted()
    try {
      await writeFile(file, audio, { mode: 0o600, signal })
      await player.play(file, signal)
    } finally {
      await rm(file, { force: true })
    }
  }

  function advance() {
    const next = pending[0]?.message
    if (playing || !next || signal.aborted) return
    pending.shift()
    playing = play(next)
      .catch(() => {
        if (!signal.aborted) logger.warn('Speech playback failed.')
      })
      .finally(() => {
        playing = undefined
        advance()
      })
  }

  return {
    signal,
    async enqueue(prepare: () => Promise<Message>) {
      signal.throwIfAborted()
      const slot: Slot = {}
      pending.push(slot)
      try {
        slot.message = await prepare()
        signal.throwIfAborted()
      } catch (error) {
        pending.splice(pending.indexOf(slot), 1)
        advance()
        throw error
      }
      const ahead = pending.indexOf(slot) + Number(playing !== undefined)
      advance()
      return ahead
    },
    async close() {
      shutdown.abort()
      await playing
    },
  }
}
