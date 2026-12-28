import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { z } from 'zod'
import { DICTATION_TEXT, type DictationPlugin } from '../../../shared/dictation'
import type { PluginNodeReady } from '../node-host'
import type { PluginManifest } from '../package-schema'
import type { PluginLifecycleController } from './controller'
import { refuse } from './refusals'
import type { PersonChannel } from './transport'
import type { LifecycleWorkspace } from './types'

/** What the plugin host can do; the app offers dictation through a plugin only where it says so. */
export const DICTATION_FEATURE = 'dictation-v1'
/**
 * An engine on the person's own computer can take hours over a long recording, so a plugin sets a
 * shorter limit itself. The host ends a request before the app's line does, which would end with it.
 */
const HOST_WAITS = 4 * 60 * 60_000
const APP_WAITS = HOST_WAITS + 60_000
/** A plugin's sentences travel over the app's line, which a frame over 16 KiB ends. */
const LONGEST_SENTENCE = 300
const LONGEST_NOTE = 200
const cut = (words: string, longest: number): string =>
  words.length > longest ? words.slice(0, longest - 1).trimEnd() + '…' : words

/**
 * What a plugin says happens to recordings, or null when it does not turn speech into text.
 * `speech.transcribe` in its first version takes one file: WebM with Opus sound from dictation, or,
 * while one still speaks, a WAV file of 16 bit, one channel, 16,000 a second, and any sound or video
 * file from an agent. Its ending tells which. It is asked of the plugin's own server, and needs this
 * sentence, which a person reads before choosing it.
 */
export function dictationNote(manifest: PluginManifest): string | null {
  const offered = manifest.hooks?.some(
    (hook) => hook.kind === 'speech.transcribe' && hook.api === 1 && hook.inputs.includes('audio'),
  )
  if (!offered || !manifest.server) return null
  const note = manifest.ui?.texts.find(({ id }) => id === 'dictation-note')?.text
  return note === undefined ? null : cut(note, LONGEST_NOTE)
}

const DictationPlugins = z.strictObject({
  /** False while an installed plugin could be missing from the list. */
  complete: z.boolean(),
  installed: z.array(z.string()),
  plugins: z.array(
    z.strictObject({ id: z.string(), name: z.string(), note: z.string().max(LONGEST_NOTE) }),
  ),
})
export interface DictationList {
  readonly complete: boolean
  /** Every installed plugin, also one that no longer turns speech into text. */
  readonly installed: readonly string[]
  readonly plugins: readonly DictationPlugin[]
}
/**
 * `error` is the plugin's own sentence when it could not, null once the text is written. `off`: the
 * plugin was not running, so it was given nothing.
 */
const Transcribed = z.union([
  z.strictObject({ error: z.string().max(LONGEST_SENTENCE).nullable() }),
  z.strictObject({ off: z.literal(true) }),
])
export type Transcribed = z.infer<typeof Transcribed>

const Answer = z.object({ text: z.string().optional(), error: z.string().optional() })

/** `fetch` gives up on a silent server after five minutes, which a long recording may take. */
function post(url: string, headers: Record<string, string>, body: string, signal: AbortSignal) {
  return new Promise<{ ok: boolean; body: string }>((resolve, reject) => {
    const asked = request(url, { method: 'POST', headers, signal }, (response) => {
      const parts: Buffer[] = []
      response.on('error', reject)
      response.on('data', (part: Buffer) => parts.push(part))
      response.on('end', () =>
        resolve({ ok: response.statusCode === 200, body: Buffer.concat(parts).toString('utf8') }),
      )
    })
    asked.on('error', reject)
    asked.end(body)
  })
}

/** The installed plugins that turn speech into text, whether they run or not. */
export async function dictationPlugins(
  controller: Pick<PluginLifecycleController, 'status' | 'declarations'>,
  visible: (id: string) => boolean,
): Promise<DictationList> {
  const { cards, evidence } = await controller.status()
  const installed = cards.filter((card) => card.installed && visible(card.id))
  // A plugin being changed keeps its card and has no readable declarations until that is done.
  let complete = evidence.pending === null
  const plugins = await Promise.all(
    installed.map(async ({ id, name }) => {
      const manifest = await controller.declarations(id)
      if (!manifest) complete = false
      const note = manifest ? dictationNote(manifest) : null
      return note === null ? [] : [{ id, name, note }]
    }),
  )
  return { complete, installed: installed.map(({ id }) => id), plugins: plugins.flat() }
}

/** Has a running plugin of this workspace turn the recording `file` into text. */
export async function transcribeWith(
  controller: Pick<PluginLifecycleController, 'screen'>,
  handle: LifecycleWorkspace,
  id: string,
  file: string,
  signal: AbortSignal,
): Promise<Transcribed> {
  let screen: ReturnType<typeof controller.screen>
  try {
    screen = controller.screen(handle, id)
  } catch {
    return { off: true }
  }
  if (dictationNote(screen.package.manifest) === null) return refuse()
  return transcribe(screen.connection, file, signal, screen.workspaceId)
}

/** The app's side of both: what it asks over its line to the plugin host. */
export function dictationOver(channel: PersonChannel) {
  return {
    async dictationPlugins(): Promise<DictationList> {
      return DictationPlugins.parse(await channel.call({ kind: 'dictation-plugins' }))
    },
    async transcribe(pluginId: string, file: string, signal: AbortSignal): Promise<Transcribed> {
      signal.throwIfAborted()
      const requestId = randomUUID()
      const cancel = () => {
        void channel.call({ kind: 'cancel-transfer', requestId }).catch(() => {})
      }
      signal.addEventListener('abort', cancel, { once: true })
      try {
        return Transcribed.parse(
          await channel.call({ kind: 'transcribe', pluginId, requestId, file }, APP_WAITS),
        )
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    },
  }
}

/**
 * Has the plugin turn the recording `file` into text, written beside it: the app's line is too
 * narrow for it. Throws when the plugin gave no answer the app can use.
 */
export async function transcribe(
  connection: Promise<Pick<PluginNodeReady, 'admin'>>,
  file: string,
  signal: AbortSignal,
  workspaceId: string,
  waits = HOST_WAITS,
): Promise<Transcribed> {
  // The limit covers a plugin that is still starting, too.
  const ends = AbortSignal.any([signal, AbortSignal.timeout(waits)])
  const ended = new Promise<never>((_, reject) => {
    const stop = () => reject(new Error('The plugin did not answer in time.'))
    if (ends.aborted) stop()
    else ends.addEventListener('abort', stop, { once: true })
  })
  ended.catch(() => undefined)
  let admin: ReturnType<PluginNodeReady['admin']>
  try {
    admin = (await Promise.race([connection, ended])).admin()
  } catch (error) {
    if (ends.aborted) throw error
    return { off: true }
  }
  const reply = await post(
    admin.url + '/transcribe',
    {
      ...admin.headers,
      'Content-Type': 'application/json',
      'X-BroCrew-Workspace': workspaceId,
    },
    JSON.stringify({ file }),
    ends,
  )
  const { text, error } = Answer.parse(JSON.parse(reply.body))
  if (reply.ok && text !== undefined) {
    await writeFile(file + DICTATION_TEXT, text, { mode: 0o600 })
    return { error: null }
  }
  const sentence = error?.trim()
  if (reply.ok || !sentence) throw new Error('The plugin did not answer the recording.')
  return { error: cut(sentence, LONGEST_SENTENCE) }
}
