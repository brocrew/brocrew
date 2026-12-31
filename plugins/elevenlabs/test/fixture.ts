import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  CALLER_AGENT,
  CONVERSATION_CONTEXT,
  type CallerAgent,
} from '../../shared/conversation-messages.js'
import { createLogger } from '../../shared/logger.js'
import { packageTestHelpers } from '../../shared/test/package-helpers.mjs'
import { startElevenLabs } from '../src/app.js'
import { systemPlayer } from '../src/player.js'

export const KEY = 'fictional-elevenlabs-key-for-tests'
export const OTHER_KEY = 'fictional-second-key-for-tests'
export const A = { slug: 'lark', name: 'Lark' }
export const B = { slug: 'wren', name: 'Wren' }
export const adminToken = 'fictional-settings-token-'.repeat(4)
export const token = 'fictional-tool-token-'.repeat(4)
const { cleanup, temporary, requestFor, connectClient } =
  packageTestHelpers('fictional-elevenlabs-')
export { temporary }

afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish()
})

export async function fakeProvider() {
  let allowKey = true
  let refusal: { status: number; detail: Record<string, string> } | undefined
  const revoked = new Map<string, string | undefined>()
  const displayed = new Map([
    ['voice-a', 'Ash'],
    ['voice-b', 'Birch'],
    ['voice-c', 'Cedar'],
    ['voice-d', ''],
  ])
  const labelled = new Map<string, { labels: Record<string, string>; description?: string }>([
    ['voice-a', { labels: { gender: 'female', accent: 'british' }, description: 'Warm and calm' }],
    ['voice-b', { labels: { gender: 'male', age: 'old' } }],
  ])
  const requests: string[] = []
  const answered: Array<string | null> = []
  const lists: Array<{ search: string | null; page: string | null }> = []
  const syntheses: Array<{ voice: string; text: string; speed?: number }> = []
  const holds = new Map<string, Promise<void>>()
  const recordings: Array<{
    model: unknown
    events: unknown
    name: string
    type: string
    format?: unknown
    bytes: string
  }> = []
  let heard = ' What was said. '
  let silent = false
  let raw: string | undefined
  let listHold: { key: string; promise: Promise<void> } | undefined
  const server = createServer(async (req, res) => {
    requests.push(req.url!)
    const url = new URL(req.url!, 'http://fixture.invalid')
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    if (!allowKey || ![KEY, OTHER_KEY].includes(String(req.headers['xi-api-key'])))
      return json(401, { detail: { message: KEY } })
    if (refusal) return json(refusal.status, { detail: refusal.detail })
    const needs = url.pathname.startsWith('/v1/speech-to-text')
      ? 'speech_to_text'
      : url.pathname.startsWith('/v1/text-to-speech/')
        ? 'text_to_speech'
        : url.pathname === '/v1/user/subscription'
          ? 'user_read'
          : url.pathname === '/v2/voices'
            ? 'voices_read'
            : undefined
    if (needs && revoked.has(needs))
      return json(401, {
        detail: {
          status: 'missing_permissions',
          message: `The API key you used is missing the permission ${revoked.get(needs) ?? needs} to execute this operation.`,
        },
      })
    if (url.pathname === '/v1/user/subscription')
      return json(200, { tier: 'creator', character_count: 1234, character_limit: 100000 })
    if (url.pathname === '/v2/voices') {
      const search = url.searchParams.get('search')
      const page = url.searchParams.get('next_page_token')
      // The key check asks for one voice; it is not a voice list and is not held or counted as one.
      if (url.searchParams.get('page_size') !== '1') {
        lists.push({ search, page })
        res.once('finish', () => answered.push(page))
        if (listHold?.key === req.headers['xi-api-key']) await listHold.promise
      }
      const voices = [...displayed].filter(
        ([, name]) => !search || name.toLowerCase().includes(search.toLowerCase()),
      )
      const start = page === null ? 0 : page === 'second' ? 2 : Number(page)
      const more = start + 2 < voices.length
      return json(200, {
        voices: voices.slice(start, start + 2).map(([voice_id, name]) => ({
          voice_id,
          name: req.headers['xi-api-key'] === OTHER_KEY ? `${name} (second key)` : name,
          ...labelled.get(voice_id),
        })),
        has_more: more,
        next_page_token: more ? (start === 0 ? 'second' : String(start + 2)) : null,
      })
    }
    if (url.pathname === '/v1/speech-to-text') {
      const sent = []
      for await (const chunk of req) sent.push(chunk)
      const form = await new Response(Buffer.concat(sent), {
        headers: { 'content-type': req.headers['content-type']! },
      }).formData()
      const file = form.get('file') as File
      recordings.push({
        model: form.get('model_id'),
        events: form.get('tag_audio_events'),
        name: file.name,
        ...(form.get('file_format') !== null && { format: form.get('file_format') }),
        type: file.type,
        bytes: await file.text(),
      })
      // A request never answered ends when the plugin drops it.
      if (silent) return void res.once('close', () => (recordings.at(-1)!.bytes = 'dropped'))
      if (raw !== undefined) return void res.writeHead(200).end(raw)
      return json(200, { language_code: 'en', text: heard, words: [] })
    }
    const voice = decodeURIComponent(url.pathname.split('/').at(-1)!)
    if (req.method !== 'POST' || url.searchParams.get('output_format') !== 'mp3_44100_128')
      return json(400, {})
    const body = []
    for await (const chunk of req) body.push(chunk)
    const { text, voice_settings } = JSON.parse(Buffer.concat(body).toString())
    syntheses.push({
      voice,
      text,
      ...(voice_settings?.speed !== undefined && { speed: voice_settings.speed }),
    })
    await holds.get(text)
    if (!displayed.has(voice)) return json(404, { detail: { message: KEY } })
    res.writeHead(200, { 'content-type': 'audio/mpeg' })
    res.end('fake-mp3:' + text)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  )
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    displayed,
    requests,
    labelled,
    answered,
    lists,
    syntheses,
    recordings,
    hears: (text: string) => (heard = text),
    neverAnswers: () => (silent = true),
    answers: (body: string) => (raw = body),
    deny: () => (allowKey = false),
    /** Every answer from here on is this refusal, with a message that must never be passed on. */
    refuseWith: (status: number, code: string, legacy = code) =>
      (refusal = { status, detail: { code, status: legacy, message: KEY } }),
    // `shownAs` lets a test make the refusal name a permission this plugin does not know.
    revoke: (permission: string, shownAs?: string) => revoked.set(permission, shownAs),
    holdLists(key = KEY) {
      const ready = Promise.withResolvers<void>()
      listHold = { key, promise: ready.promise }
      return () => {
        listHold = undefined
        ready.resolve()
      }
    },
    hold(text: string) {
      const ready = Promise.withResolvers<void>()
      holds.set(text, ready.promise)
      return ready.resolve
    },
  }
}

export async function boot({
  home = temporary(),
  provider,
  player = { introAvailable: () => true, intro: async () => {}, play: async () => {} },
  withKey = true,
  spareMs,
  progressMs,
  transcribeMs,
}: {
  home?: string
  provider?: Awaited<ReturnType<typeof fakeProvider>>
  player?: ReturnType<typeof systemPlayer>
  withKey?: boolean
  spareMs?: number
  progressMs?: number
  transcribeMs?: number
} = {}) {
  provider ??= await fakeProvider()
  const logs: string[] = []
  const opened: string[] = []
  const app = await startElevenLabs(
    { home, port: 0, token, adminToken },
    {
      baseUrl: provider.baseUrl,
      player,
      logger: createLogger('fixture', (line) => logs.push(line)),
      openBrowser: async (url) => void opened.push(url),
      spareMs,
      progressMs,
      transcribeMs,
    },
  )
  const url = `http://127.0.0.1:${(app.httpServer.address() as AddressInfo).port}`
  const closing: Array<() => Promise<void>> = []
  let open = true
  async function stop() {
    if (!open) return
    open = false
    for (const close of closing) await close()
    await app.close()
  }
  cleanup.push(stop)
  async function client() {
    const agent = new Client({ name: 'fixture', version: '0.0.0' })
    await connectClient(
      agent,
      new StreamableHTTPClientTransport(new URL(url + '/mcp'), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    )
    closing.push(() => agent.close())
    return agent
  }
  const request = requestFor(url)
  const apply = async (payload: Record<string, unknown>) =>
    request('/v1/configuration', adminToken, { payload, configRevision: 0 })
  const view = async () => (await request('/v1/configuration', adminToken)).body
  const primary = await client()
  const raw = async (
    name: string,
    args: Record<string, unknown> = {},
    agent: CallerAgent | null = A,
    conversation = 'first',
    session = primary,
  ) =>
    session.callTool(
      {
        name,
        arguments: args,
        _meta: {
          [CONVERSATION_CONTEXT]: {
            workspace: 'fictional',
            conversation,
            label: 'Fictional',
          },
          ...(agent && { [CALLER_AGENT]: agent }),
        },
      },
      undefined,
      { timeout: 5000 },
    ) as Promise<{ isError?: boolean; content: Array<{ text: string }> }>
  const meta = (agent: CallerAgent) => ({
    [CONVERSATION_CONTEXT]: { workspace: 'fictional', conversation: 'first', label: 'Fictional' },
    [CALLER_AGENT]: agent,
  })
  /** Stops the plugin while its callers stay connected. */
  async function shutDown() {
    open = false
    await app.close()
  }
  async function call(...args: Parameters<typeof raw>) {
    const result = await raw(...args)
    expect(result.isError, result.content[0].text).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  async function refuse(...args: Parameters<typeof raw>) {
    const result = await raw(...args)
    expect(result.isError).toBe(true)
    return result.content[0].text
  }
  if (withKey) expect((await apply({ action: 'save-key', key: KEY })).status).toBe(200)
  return {
    home,
    url,
    provider,
    logs,
    opened,
    request,
    apply,
    view,
    client,
    primary,
    raw,
    call,
    refuse,
    stop,
    meta,
    shutDown,
  }
}
