import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { SpeechError } from '../../shared/speaking/errors.js'
import type { VoiceMaker } from '../../shared/speaking/speech.js'
import voices from '../voices/voices.json' with { type: 'json' }
import { downloadReadiness, type engineStore } from './download.js'
import { EngineFailed, type engineProgram, NotStarted } from './program.js'

/** The voices are not on this computer yet. */
export class NotDownloaded extends SpeechError {
  constructor(readonly downloading: boolean) {
    super(
      downloading ? 'The voices are still downloading.' : 'The voices are not downloaded.',
      'The person can download them in Settings → Plugins → Private Speech.',
    )
  }
}
export class CouldNotStart extends SpeechError {
  constructor() {
    super(
      'Private Speech could not start.',
      'The person can close other programs, then you can try again.',
    )
  }
}

/** One sentence is heard after about 3 seconds; more at once would keep the person waiting. */
const PART = 100
const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })

/** The engine takes what stands in brackets as an instruction and leaves it unspoken. */
const BRACKETS = /[\p{Ps}\p{Pe}]/gu

/**
 * Cuts a text after sentences and lines, and puts short ones together. Each line is written out
 * only when its turn comes, so that a long text begins as soon as a short one.
 */
export function* parts(text: string, writtenOut: (line: string) => string): Generator<string> {
  let part = ''
  for (const line of text.split('\n'))
    for (const { segment } of sentences.segment(`${writtenOut(line).replace(BRACKETS, '')}\n`)) {
      if (part.length + segment.length > PART && part.trim()) {
        yield part.trim()
        part = ''
      }
      part += segment
    }
  if (part.trim()) yield part.trim()
}

/** Speaks with the made-up voices of this plugin, on this computer. `clips` holds their sound. */
export function voiceMaker(
  store: Pick<ReturnType<typeof engineStore>, 'files' | 'state'>,
  program: ReturnType<typeof engineProgram>,
  clips: string,
  writingOut: (text: string) => (line: string) => string,
): VoiceMaker {
  const clip = async (id: string) =>
    (await readFile(path.join(clips, `${id}.flac`))).toString('base64')
  const inParts = (text: string) => parts(text, writingOut(text))
  return {
    name: 'Private Speech',
    kind: 'wav',
    // Bytes 28 to 31 of a WAV file say how many bytes it has for a second.
    seconds: (audio) => audio.length / audio.readUInt32LE(28),
    open() {
      const readiness = downloadReadiness(store)
      if (!readiness.ready) throw new NotDownloaded(readiness.downloading)
      return {
        voices: async () =>
          voices.map(({ id, name, detail }) => ({ id, name, labels: { sounds: detail } })),
        async make(id, text, signal) {
          try {
            return await program.ask(
              '/tts',
              {
                input: text,
                speaker_ref_b64: await clip(id),
                // The same words sound the same each time.
                seed: 1,
              },
              signal,
              async (response) => Buffer.from(await response.arrayBuffer()),
            )
          } catch (error) {
            signal.throwIfAborted()
            if (error instanceof NotStarted) throw new CouldNotStart()
            if (error instanceof EngineFailed)
              throw new SpeechError('Private Speech could not make the speech. Try again.')
            throw error
          }
        },
      }
    },
    parts: { message: inParts, reading: inParts },
    // The engine makes one thing at a time, so whatever plays goes first.
    early: false,
    noVoices: 'There are no voices.',
  }
}
