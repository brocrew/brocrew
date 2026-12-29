import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { DICTATION_TEXT } from '../../../shared/dictation'
import type { PluginNodeReady } from '../node-host'
import type { PluginManifest } from '../package-schema'
import type { PluginLifecycleController } from './controller'
import {
  callUntil,
  cut,
  HOST_WAITS,
  LONGEST_SENTENCE,
  NotRunning,
  pluginsWith,
  runningPlugin,
  speechNote,
  SpeechPluginShape,
  withItsServer,
  type SpeechPlugins,
} from './speech'
import type { PersonChannel } from './transport'
import type { LifecycleWorkspace } from './types'

/** What the plugin host can do; the app offers dictation through a plugin only where it says so. */
export const DICTATION_FEATURE = 'dictation-v1'

/**
 * What a plugin says happens to recordings, or null when it does not turn speech into text.
 * `speech.transcribe` in its first version takes one file: WebM with Opus sound from dictation, or,
 * while one still speaks, a WAV file of 16 bit, one channel, 16,000 a second, and any sound or video
 * file from an agent. Its ending tells which.
 */
export const dictationNote = (manifest: PluginManifest): string | null =>
  speechNote(
    manifest,
    ({ kind, inputs }) => kind === 'speech.transcribe' && inputs.includes('audio'),
    'dictation-note',
  )

const DictationPlugins = z.strictObject({
  complete: z.boolean(),
  installed: z.array(z.string()),
  plugins: z.array(SpeechPluginShape),
})
/** `error` is the plugin's own sentence when it could not, null once the text is written. */
const Transcribed = z.union([
  z.strictObject({ error: z.string().max(LONGEST_SENTENCE).nullable() }),
  NotRunning,
])
export type Transcribed = z.infer<typeof Transcribed>

const Answer = z.object({ text: z.string().optional(), error: z.string().optional() })

/** The installed plugins that turn speech into text, whether they run or not. */
export const dictationPlugins = (
  controller: Pick<PluginLifecycleController, 'status' | 'declarations'>,
  visible: (id: string) => boolean,
): Promise<SpeechPlugins> => pluginsWith(controller, visible, dictationNote)

/** Has a running plugin of this workspace turn the recording `file` into text. */
export async function transcribeWith(
  controller: Pick<PluginLifecycleController, 'screen'>,
  handle: LifecycleWorkspace,
  id: string,
  file: string,
  signal: AbortSignal,
): Promise<Transcribed> {
  const plugin = runningPlugin(controller, handle, id, dictationNote)
  if ('off' in plugin) return plugin
  return transcribe(plugin.connection, file, signal, plugin.workspaceId)
}

/** The app's side of both: what it asks over its line to the plugin host. */
export function dictationOver(channel: PersonChannel) {
  return {
    async dictationPlugins(): Promise<SpeechPlugins> {
      return DictationPlugins.parse(await channel.call({ kind: 'dictation-plugins' }))
    },
    async transcribe(pluginId: string, file: string, signal: AbortSignal): Promise<Transcribed> {
      return Transcribed.parse(
        await callUntil(channel, { kind: 'transcribe', pluginId, file }, signal),
      )
    },
  }
}

/**
 * Has the plugin turn the recording `file` into text, written beside it: the app's line is too
 * narrow for it. Throws when the plugin gave no answer the app can use.
 */
export const transcribe = (
  connection: Promise<Pick<PluginNodeReady, 'admin'>>,
  file: string,
  signal: AbortSignal,
  workspaceId: string,
  waits = HOST_WAITS,
): Promise<Transcribed> =>
  withItsServer(connection, workspaceId, signal, waits, async (ask) => {
    const reply = await ask('/transcribe', { file })
    const { text, error } = Answer.parse(JSON.parse(reply.body))
    if (reply.ok && text !== undefined) {
      await writeFile(file + DICTATION_TEXT, text, { mode: 0o600 })
      return { error: null }
    }
    const sentence = error?.trim()
    if (reply.ok || !sentence) throw new Error('The plugin did not answer the recording.')
    return { error: cut(sentence, LONGEST_SENTENCE) }
  })
