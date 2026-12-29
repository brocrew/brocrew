import { z } from 'zod'
import type { SpeakingAgent, SpeakingPhase } from '../../../shared/speaking'
import type { SpeechPlugin } from '../../../shared/speech-choice'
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

/** What the plugin host can do; the app has a plugin read aloud only where it says so. */
export const SPEAKING_FEATURE = 'speaking-v1'
/** The list of plugins is asked for often, so one that is slow to say it does not hold it up. */
const USED_WITHIN = 3_000

/**
 * What a plugin says happens to texts, or null when it does not speak. `speech.speak` in its first
 * version takes a file of plain text and the agent it is by, and plays the sound itself, in one line
 * with what agents say through its tools; an agent without a voice there is read in the computer's
 * own. All of its tools count as speaking: while a person has someone else speak, agents get none
 * of them.
 */
export const speakingNote = (manifest: PluginManifest): string | null =>
  speechNote(manifest, ({ kind }) => kind === 'speech.speak', 'read-aloud-note')

export interface SpeakingPlugin extends SpeechPlugin {
  /** Whether an agent has a voice there already, or null where that isn't asked or known. */
  readonly used: boolean | null
  /** False only where the plugin says that it cannot speak yet, as while its voices are missing. */
  readonly ready: boolean
}
const SpeakingPlugins = z.strictObject({
  complete: z.boolean(),
  installed: z.array(z.string()),
  plugins: z.array(SpeechPluginShape.extend({ used: z.boolean().nullable(), ready: z.boolean() })),
})
/** `error` is the plugin's own sentence when it could not, null once it was played to the end. */
const Spoken = z.union([
  z.strictObject({ error: z.string().max(LONGEST_SENTENCE).nullable() }),
  NotRunning,
])
export type Spoken = z.infer<typeof Spoken>
export const SpeakingAgentShape = z.strictObject({
  slug: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
})
const Progress = z.strictObject({ phase: z.enum(['waiting', 'playing']) })
/** One line of a plugin's answer: how far it is, and at last how it ended. */
const Line = z.object({
  state: z.enum(['waiting', 'playing', 'played']).optional().catch(undefined),
  error: z.string().optional(),
})
const Standing = z.object({ used: z.boolean(), ready: z.boolean().default(true) })
const UNKNOWN = { used: null, ready: true }

/** The installed plugins that speak, whether they run or not. Those already `met` aren't asked. */
export async function speakingPlugins(
  controller: Pick<PluginLifecycleController, 'status' | 'declarations' | 'screen'>,
  handle: LifecycleWorkspace,
  visible: (id: string) => boolean,
  met: readonly string[],
): Promise<SpeechPlugins<SpeakingPlugin>> {
  const list = await pluginsWith(controller, visible, speakingNote)
  const standing = async (id: string): Promise<Pick<SpeakingPlugin, 'used' | 'ready'>> => {
    if (met.includes(id)) return UNKNOWN
    try {
      const plugin = runningPlugin(controller, handle, id, speakingNote)
      if ('off' in plugin) return UNKNOWN
      const { connection, workspaceId } = plugin
      const never = new AbortController().signal
      const said = await withItsServer(connection, workspaceId, never, USED_WITHIN, (ask) =>
        ask('/speak'),
      )
      return 'off' in said || !said.ok ? UNKNOWN : Standing.parse(JSON.parse(said.body))
    } catch {
      return UNKNOWN
    }
  }
  const plugins = await Promise.all(
    list.plugins.map(async (one) => ({ ...one, ...(await standing(one.id)) })),
  )
  return { ...list, plugins }
}

/** Has a running plugin of this workspace read the text in `file` aloud. */
export async function speakWith(
  controller: Pick<PluginLifecycleController, 'screen'>,
  handle: LifecycleWorkspace,
  id: string,
  text: { readonly file: string; readonly agent: SpeakingAgent },
  signal: AbortSignal,
  phase: (now: SpeakingPhase) => void,
): Promise<Spoken> {
  const plugin = runningPlugin(controller, handle, id, speakingNote)
  if ('off' in plugin) return plugin
  return speak(plugin.connection, text, signal, plugin.workspaceId, phase)
}

/** The app's side of both: what it asks over its line to the plugin host. */
export function speakingOver(channel: PersonChannel) {
  return {
    async speakingPlugins(met: readonly string[]): Promise<SpeechPlugins<SpeakingPlugin>> {
      return SpeakingPlugins.parse(await channel.call({ kind: 'speaking-plugins', met }))
    },
    async speak(
      pluginId: string,
      file: string,
      agent: SpeakingAgent,
      signal: AbortSignal,
      phase: (now: SpeakingPhase) => void,
    ): Promise<Spoken> {
      return Spoken.parse(
        await callUntil(channel, { kind: 'speak', pluginId, file, agent }, signal, (value) =>
          phase(Progress.parse(value).phase),
        ),
      )
    },
  }
}

/**
 * Has the plugin read a text aloud, for as long as the request to it stays open: ending that stops
 * the sound. Throws when the plugin ended its answer without saying how it went.
 */
export const speak = (
  connection: Promise<Pick<PluginNodeReady, 'admin'>>,
  text: { readonly file: string; readonly agent: SpeakingAgent },
  signal: AbortSignal,
  workspaceId: string,
  phase: (now: SpeakingPhase) => void,
  waits = HOST_WAITS,
): Promise<Spoken> =>
  withItsServer(connection, workspaceId, signal, waits, async (ask) => {
    let rest = ''
    let last: z.infer<typeof Line> | undefined
    const read = (line: string) => {
      if (line.trim() === '') return
      last = Line.parse(JSON.parse(line))
      if (last.state === 'waiting' || last.state === 'playing') phase(last.state)
    }
    await ask('/speak', text, (part) => {
      const lines = (rest + part).split('\n')
      rest = lines.pop()!
      lines.forEach(read)
    })
    read(rest)
    const sentence = last?.error?.trim()
    if (sentence) return { error: cut(sentence, LONGEST_SENTENCE) }
    if (last?.state !== 'played') throw new Error('The plugin did not say how reading went.')
    return { error: null }
  })
