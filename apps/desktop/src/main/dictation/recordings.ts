import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { DictationResult } from '../../shared/dictation'
import type { SpeechPlugin } from '../../shared/speech-choice'
import type { HeardOnThisMac } from '../voice/file'
import { inTurn } from './in-turn'

/** Of the places for recordings on their way to a plugin, one stays the person's. */
const AT_ONCE = 3

/** What came of a recording: its text and who made it, or why there is none. */
export type RecordingText =
  | {
      readonly text: string
      /** The plugin's name, or null for this Mac. */
      readonly by: string | null
      /** The one language this Mac took it for, and its mean confidence in the words, 0 to 1. */
      readonly heard?: { readonly language: string; readonly confidence?: number }
    }
  | { readonly none: 'nobody-chosen' }
  /** The plugin was not running, so it was given nothing. */
  | { readonly none: 'plugin-off'; readonly name: string }
  /** `said` is the plugin's own sentence, or null when it gave no answer at all. */
  | { readonly none: 'plugin'; readonly name: string; readonly said: string | null }
  | { readonly none: 'mac-asks' }
  | {
      readonly none: 'mac'
      readonly error: string
      readonly language?: string
      readonly languages?: string
    }

export interface WaysToText {
  chosen(): SpeechPlugin | null
  /** Has a plugin turn a file in a folder of the app's own into text. */
  through(plugin: string, file: string): Promise<DictationResult>
  /** Where this computer has a way of its own. */
  readonly own?: (
    file: string,
    language: string | undefined,
    asking: (is: boolean) => void,
  ) => Promise<HeardOnThisMac>
  newFolder(): Promise<string>
  remove(folder: string): Promise<void>
  /** The text written beside a recording. */
  textBeside(file: string): Promise<string>
}

async function contentOf(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/**
 * macOS' question to the person whether this app may use speech recognition. It can stand for long,
 * and every recording for this Mac waits behind it: whoever asked for one need not.
 */
function macOsQuestion() {
  let stands = false
  const waiting = new Set<() => void>()
  return {
    is(asking: boolean): void {
      stands = asking
      if (asking) for (const tell of waiting) tell()
    },
    /** The text, or that macOS is asking. */
    async orThat(text: Promise<RecordingText>): Promise<RecordingText> {
      if (stands) return { none: 'mac-asks' }
      let tell!: () => void
      const asked = new Promise<RecordingText>((resolve) => {
        tell = () => resolve({ none: 'mac-asks' })
      })
      waiting.add(tell)
      return Promise.race([text, asked]).finally(() => waiting.delete(tell))
    },
  }
}

/**
 * Agents' recordings as text, by the way the person chose at the microphone. The same recording
 * again joins the one on its way or gets the text that came, so nothing is sent, or paid for,
 * twice while the app runs. Where one failed, the next call tries again.
 */
export function createRecordings(ways: WaysToText) {
  const known = new Map<string, Promise<RecordingText>>()
  const macOs = macOsQuestion()
  const plugins = inTurn(AT_ONCE)
  // The Mac's recognition does two at once no faster than one after the other.
  const mac = inTurn(1)

  async function throughPlugin(plugin: SpeechPlugin, file: string): Promise<RecordingText> {
    const came = await ways.through(plugin.id, file)
    if (came.ok) return { text: came.text, by: plugin.name }
    if (came.off) return { none: 'plugin-off', name: plugin.name }
    return { none: 'plugin', name: plugin.name, said: came.error }
  }

  /** Throws when the file cannot be read. */
  return async function textOf(file: string, language?: string): Promise<RecordingText> {
    const plugin = ways.chosen()
    const { own } = ways
    if (!plugin && !own) return { none: 'nobody-chosen' }

    async function onThisMac(copy: string): Promise<RecordingText> {
      const heard = await own!(copy, language, macOs.is).finally(() => macOs.is(false))
      if ('error' in heard) return { none: 'mac', ...heard }
      return { text: await ways.textBeside(copy), by: null, heard }
    }

    const folder = await ways.newFolder()
    // Its own ending says what kind it is. The text is written beside it, so not where it lies.
    const copy = join(folder, `recording${extname(file)}`)
    let key: string
    try {
      await copyFile(file, copy, constants.COPYFILE_FICLONE)
      key = [plugin ? `plugin ${plugin.id}` : `mac ${language ?? ''}`, await contentOf(copy)].join()
    } catch (error) {
      await ways.remove(folder)
      throw error
    }
    const answer = (text: Promise<RecordingText>) => (plugin ? text : macOs.orThat(text))
    const before = known.get(key)
    if (before) {
      await ways.remove(folder)
      return answer(before)
    }
    const turnIntoText = async (): Promise<RecordingText> => {
      const came = await (
        plugin ? plugins(() => throughPlugin(plugin, copy)) : mac(() => onThisMac(copy))
      ).catch((error: unknown): RecordingText => {
        console.warn('A recording was not turned into text.', error)
        return plugin
          ? { none: 'plugin', name: plugin.name, said: null }
          : { none: 'mac', error: 'protocol' }
      })
      if ('none' in came) known.delete(key)
      await ways.remove(folder)
      return came
    }
    const text = turnIntoText()
    known.set(key, text)
    return answer(text)
  }
}
export type TextOfRecording = ReturnType<typeof createRecordings>
