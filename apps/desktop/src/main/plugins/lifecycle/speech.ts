import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { z } from 'zod'
import type { SpeechPlugin } from '../../../shared/speech-choice'
import type { PluginNodeReady } from '../node-host'
import type { PluginManifest } from '../package-schema'
import type { PluginLifecycleController } from './controller'
import { refuse } from './refusals'
import type { PersonChannel } from './transport'
import type { LifecycleWorkspace } from './types'

/**
 * An engine on the person's own computer can take hours over a long recording, so a plugin sets a
 * shorter limit itself. The host ends a request before the app's line does, which would end with it.
 */
export const HOST_WAITS = 4 * 60 * 60_000
const APP_WAITS = HOST_WAITS + 60_000
/** A plugin's sentences travel over the app's line, which a frame over 16 KiB ends. */
export const LONGEST_SENTENCE = 300
const LONGEST_NOTE = 200
export const SPEECH_READINESS_FEATURE = 'speech-readiness-v1'
export const SPEECH_READY_FEATURE = 'speech-ready-v1'
const READINESS_WAIT = 2_000
export const cut = (words: string, longest: number): string =>
  words.length > longest ? words.slice(0, longest - 1).trimEnd() + '…' : words

type Hook = NonNullable<PluginManifest['hooks']>[number]
/**
 * The sentence a person reads before choosing the plugin for this, or null when it does not offer
 * it: a hook in its first version, asked of the plugin's own server, and that sentence.
 */
export function speechNote(
  manifest: PluginManifest,
  offers: (hook: Hook) => boolean,
  text: string,
): string | null {
  if (!manifest.server || !manifest.hooks?.some((hook) => hook.api === 1 && offers(hook)))
    return null
  const note = manifest.ui?.texts.find(({ id }) => id === text)?.text
  return note === undefined ? null : cut(note, LONGEST_NOTE)
}

const SpeechPluginShape = z.strictObject({
  id: z.string(),
  name: z.string(),
  note: z.string().max(LONGEST_NOTE),
  unavailable: z.string().max(LONGEST_SENTENCE).optional(),
  ready: z.literal(true).optional(),
})
export const SpeechPluginsShape = z.strictObject({
  complete: z.boolean(),
  installed: z.array(z.string()),
  plugins: z.array(SpeechPluginShape),
})
export interface SpeechPlugins {
  /** False while an installed plugin could be missing from the list. */
  readonly complete: boolean
  /** Every installed plugin, also one that no longer offers this. */
  readonly installed: readonly string[]
  readonly plugins: readonly SpeechPlugin[]
}

/** The installed plugins with such a sentence, whether they run or not. */
export async function pluginsWith(
  controller: Pick<PluginLifecycleController, 'status' | 'declarations' | 'screen'>,
  visible: (id: string) => boolean,
  noteOf: (manifest: PluginManifest) => string | null,
  direction: 'dictation' | 'speaking',
  handle?: LifecycleWorkspace,
  reportReady = false,
): Promise<SpeechPlugins> {
  const { cards, evidence } = await controller.status()
  const installed = cards.filter((card) => card.installed && visible(card.id))
  // A plugin being changed keeps its card and has no readable declarations until that is done.
  let complete = evidence.pending === null
  const plugins = await Promise.all(
    installed.map(async ({ id, name }) => {
      const manifest = await controller.declarations(id)
      if (!manifest) complete = false
      const note = manifest ? noteOf(manifest) : null
      if (note === null) return []
      const readiness = handle
        ? await speechReadiness(controller, handle, id, noteOf, direction, reportReady).catch(
            () => ({}),
          )
        : {}
      return [{ id, name, note, ...readiness }]
    }),
  )
  return { complete, installed: installed.map(({ id }) => id), plugins: plugins.flat() }
}

/** The plugin was not running, so it was given nothing. */
export const NotRunning = z.strictObject({ off: z.literal(true) })
type NotRunning = z.infer<typeof NotRunning>
type Connection = Promise<Pick<PluginNodeReady, 'admin'>>

/** A running plugin of this workspace that offers this. */
export function runningPlugin(
  controller: Pick<PluginLifecycleController, 'screen'>,
  handle: LifecycleWorkspace,
  id: string,
  noteOf: (manifest: PluginManifest) => string | null,
): { connection: Connection; workspaceId: string } | NotRunning {
  let screen: ReturnType<typeof controller.screen>
  try {
    screen = controller.screen(handle, id)
  } catch {
    return { off: true }
  }
  if (noteOf(screen.package.manifest) === null) return refuse()
  return { connection: screen.connection, workspaceId: screen.workspaceId }
}

interface PluginReply {
  readonly ok: boolean
  readonly body: string
}
/** Asks the plugin's own server; `arrived` sees each part of its answer. */
export type AskThePlugin = (
  path: string,
  body?: unknown,
  arrived?: (part: string) => void,
) => Promise<PluginReply>

/** Works with the plugin's server, until `signal` or the limit ends its requests. */
export async function withItsServer<T>(
  connection: Connection,
  workspaceId: string,
  signal: AbortSignal,
  waits: number,
  work: (ask: AskThePlugin) => Promise<T>,
): Promise<T | NotRunning> {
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
  // `fetch` gives up on a silent server after five minutes, which a long recording may take.
  return work(
    (path, body, arrived) =>
      new Promise((resolve, reject) => {
        const headers = {
          ...admin.headers,
          'Content-Type': 'application/json',
          'X-BroCrew-Workspace': workspaceId,
        }
        const method = body === undefined ? 'GET' : 'POST'
        const asked = request(admin.url + path, { method, headers, signal: ends }, (response) => {
          let answer = ''
          response.setEncoding('utf8')
          response.on('error', reject)
          response.on('data', (part: string) => {
            answer += part
            try {
              arrived?.(part)
            } catch (error) {
              // Thrown on, it would end the service all plugins run in.
              asked.destroy()
              reject(error as Error)
            }
          })
          response.on('end', () => resolve({ ok: response.statusCode === 200, body: answer }))
        })
        asked.on('error', reject)
        asked.end(body === undefined ? undefined : JSON.stringify(body))
      }),
  )
}

const Readiness = z.discriminatedUnion('ready', [
  z.object({ ready: z.literal(true) }),
  z.object({ ready: z.literal(false), reason: z.string().trim().min(1) }),
])
const ReadinessReply = z.object({
  dictation: z.unknown().optional(),
  speaking: z.unknown().optional(),
})

/** Unknown replies keep the declared capability without claiming that it is ready. */
async function speechReadiness(
  controller: Pick<PluginLifecycleController, 'screen'>,
  handle: LifecycleWorkspace,
  id: string,
  noteOf: (manifest: PluginManifest) => string | null,
  direction: keyof z.infer<typeof ReadinessReply>,
  reportReady: boolean,
): Promise<Pick<SpeechPlugin, 'ready' | 'unavailable'>> {
  const plugin = runningPlugin(controller, handle, id, noteOf)
  if ('off' in plugin) return {}
  const readiness = await withItsServer(
    plugin.connection,
    plugin.workspaceId,
    new AbortController().signal,
    READINESS_WAIT,
    async (ask) => {
      const reply = await ask('/speech-readiness')
      if (!reply.ok) return {}
      const said = Readiness.safeParse(ReadinessReply.parse(JSON.parse(reply.body))[direction])
      if (!said.success) return {}
      if (said.data.ready) return reportReady ? { ready: true as const } : {}
      return { unavailable: cut(said.data.reason, LONGEST_SENTENCE) }
    },
  )
  return 'off' in readiness ? {} : readiness
}

/** The app's side: one call to the plugin host that `signal` can end. */
export async function callUntil(
  channel: PersonChannel,
  command: Record<string, unknown>,
  signal: AbortSignal,
  progress?: (value: unknown) => void,
): Promise<unknown> {
  signal.throwIfAborted()
  const requestId = randomUUID()
  const cancel = () => {
    void channel.call({ kind: 'cancel-transfer', requestId }).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await channel.call({ ...command, requestId }, APP_WAITS, (value) => {
      progress?.(value)
      return true
    })
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
