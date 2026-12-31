import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFile, stat, writeFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import {
  dictationNote,
  dictationPlugins,
  transcribe,
  transcribeWith,
} from '../src/main/plugins/lifecycle/dictation'
import { parsePluginManifest, type PluginManifest } from '../src/main/plugins/package-schema'
import { deferred, fixture } from './plugin-lifecycle-fixtures'
import {
  cleanupSpeechPlugins,
  connectedPlugin,
  json,
  pluginServer,
  type PluginAnswer,
} from './speech-plugin-fixtures'

const ID = 'fictional-speech'
const NOTE = 'Recordings go to a fictional service, which forgets them.'
afterEach(cleanupSpeechPlugins)

/** The fixture's package as a plugin that turns speech into text. */
function speaking(manifest: PluginManifest, change: Record<string, unknown> = {}): PluginManifest {
  return parsePluginManifest(
    Buffer.from(
      JSON.stringify({
        ...manifest,
        format: 2,
        authors: ['brocrew'],
        executor: { kind: 'node', entry: manifest.server!.entry },
        ui: { ...manifest.ui, texts: [{ id: 'dictation-note', text: NOTE }] },
        hooks: [
          { id: 'dictation', kind: 'speech.transcribe', api: 1, optional: true, inputs: ['audio'] },
        ],
        ...change,
      }),
    ),
  )
}

describe('what a plugin that turns speech into text brings', () => {
  const base = async () => (await fixture()).pkg.manifest
  const hook = {
    id: 'dictation',
    kind: 'speech.transcribe',
    api: 1,
    optional: true,
    inputs: ['audio'],
  }

  it('is offered with the sentence of its own', async () => {
    expect(dictationNote(speaking(await base()))).toBe(NOTE)
  })

  const note = (text: string) => [{ id: 'dictation-note', text }]
  it.each([
    ['no such sentence', [], {}],
    ['a later version of the agreement', note(NOTE), { api: 2 }],
    ['no sound among its inputs', note(NOTE), { inputs: ['vocabulary'] }],
  ])('is not offered with %s', async (_, texts, declared) => {
    const manifest = await base()
    const change = { ui: { ...manifest.ui, texts }, hooks: [{ ...hook, ...declared }] }
    expect(dictationNote(speaking(manifest, change))).toBeNull()
  })

  it('cuts a sentence too long to stand beside a button', async () => {
    const manifest = await base()
    const ui = { ...manifest.ui, texts: note('fictional words '.repeat(100)) }
    const shown = dictationNote(speaking(manifest, { ui }))!
    expect(shown).toMatch(/^fictional words .*…$/)
    expect(shown.length).toBeLessThanOrEqual(200)
  })

  it('says so while a plugin that is being changed could be missing from the list', async () => {
    const manifest = speaking(await base())
    const list = (pending: string | null, declared: PluginManifest | undefined) =>
      dictationPlugins(
        {
          status: async () =>
            ({
              cards: [{ id: ID, name: 'Fictional Speech', installed: true }],
              evidence: { installed: [ID], pending },
            }) as never,
          declarations: async () => declared,
          screen: () => {
            throw new Error('No running plugin.')
          },
        },
        () => true,
      )
    const one = { id: ID, name: 'Fictional Speech', note: NOTE }
    expect(await list(null, manifest)).toEqual({
      complete: true,
      installed: [ID],
      plugins: [one],
    })
    expect(await list(null, { ...manifest, hooks: [] })).toEqual({
      complete: true,
      installed: [ID],
      plugins: [],
    })
    expect(await list(ID, undefined)).toMatchObject({ complete: false, plugins: [] })
    expect(await list(null, undefined)).toMatchObject({ complete: false, plugins: [] })
  })
})

it('gives up by itself on a plugin that does not answer', async () => {
  const f = await fixture()
  // The time is up once the plugin has the recording, however slow this computer is.
  const time = new AbortController()
  const limit = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(time.signal)
  try {
    const plugin = await pluginServer(() => time.abort())
    await expect(
      transcribe(
        Promise.resolve(plugin),
        join(f.root, 'one.webm'),
        new AbortController().signal,
        'fictional',
        50,
      ),
    ).rejects.toThrow()
    expect(limit).toHaveBeenCalledExactlyOnceWith(50)
    expect(plugin.asked).toHaveLength(1)
  } finally {
    limit.mockRestore()
  }
})

it('counts the time a plugin takes to start, and a cancel while it does', async () => {
  const starting = new Promise<never>(() => {})
  const cancelled = new AbortController()
  const send = (waits?: number) =>
    transcribe(starting, 'fictional.webm', cancelled.signal, 'fictional', waits)
  await expect(send(50)).rejects.toThrow()
  const sent = send()
  cancelled.abort()
  await expect(sent).rejects.toThrow()
  await expect(send()).rejects.toThrow()
})

it('says that a plugin that is not running was given nothing', async () => {
  const notStarted = Promise.reject(new Error('fictional end'))
  const { signal } = new AbortController()
  expect(await transcribe(notStarted, 'fictional.webm', signal, 'fictional')).toEqual({ off: true })
  const controller = {
    screen: () => {
      throw new Error('fictional: not running')
    },
  }
  expect(await transcribeWith(controller, {} as never, ID, 'fictional.webm', signal)).toEqual({
    off: true,
  })
})

describe('a recording over the line to the plugins', () => {
  async function connected(answer: PluginAnswer, readiness?: PluginAnswer) {
    const f = await connectedPlugin(ID, speaking, answer, readiness)
    const file = join(f.root, 'one.webm')
    await writeFile(file, 'fictional sound')
    const signal = new AbortController()
    return { ...f, file, signal, send: () => f.client.transcribe!(ID, file, signal.signal) }
  }

  it('lists the plugin by its name and brings back a text no message could hold', async () => {
    const text = 'fictional words '.repeat(4_000)
    const f = await connected((_, response) => json(response, 200, { text }))
    expect(await f.client.dictationPlugins!()).toEqual({
      complete: true,
      installed: [ID],
      plugins: [{ id: ID, name: 'Fictional Speech', note: NOTE }],
    })
    expect(await f.send()).toEqual({ error: null })
    expect(await readFile(f.file + '.txt', 'utf8')).toBe(text)
    if (process.platform !== 'win32') expect((await stat(f.file + '.txt')).mode & 0o777).toBe(0o600)
    expect(f.plugin.asked).toEqual([
      { url: '/v1/transcribe', authorization: 'Bearer fictional', file: f.file },
    ])
    await f.lineStands()
  })

  it('marks a declared plugin only when that workspace reports an unready direction', async () => {
    const reason = 'Set up the fictional plugin to dictate.'
    let reply: unknown = { dictation: { ready: false, reason }, speaking: 'malformed sibling' }
    const f = await connected(
      (_, response) => json(response, 400, { error: reason }),
      (_, response) => json(response, 200, reply),
    )
    const visible = { id: ID, name: 'Fictional Speech', note: NOTE }
    const expected = { complete: true, installed: [ID], plugins: [visible] }
    expect(await f.client.dictationPlugins!()).toEqual({
      ...expected,
      plugins: [{ ...visible, unavailable: reason }],
    })
    expect(f.plugin.checked).toEqual([
      {
        method: 'GET',
        authorization: 'Bearer fictional',
        workspace: expect.any(String),
      },
    ])

    expect(await f.send()).toEqual({ error: reason })
    expect(f.plugin.asked).toHaveLength(1)
    expect(f.plugin.checked).toHaveLength(1)
    for (const answer of [
      { dictation: { ready: true } },
      { dictation: { ready: false } },
      { speaking: 'malformed sibling' },
      { ready: false, reason },
    ]) {
      reply = answer
      expect(await f.client.dictationPlugins!()).toEqual(expected)
    }
    await f.lineStands()
  })

  it('keeps the declared offer if the readiness reply times out', async () => {
    const f = await connected(
      (_, response) => json(response, 200, { text: 'words' }),
      () => {},
    )
    expect(await f.client.dictationPlugins!()).toMatchObject({
      complete: true,
      plugins: [{ id: ID, name: 'Fictional Speech', note: NOTE }],
    })
    expect(f.plugin.checked).toHaveLength(1)
    expect(await f.send()).toEqual({ error: null })
    expect(f.plugin.checked).toHaveLength(1)
  })

  it('gives the action its original time to connect to a starting plugin', async () => {
    const f = await fixture()
    const manifest = speaking(f.pkg.manifest)
    const plugin = await pluginServer((_, response) => json(response, 200, { text: 'words' }))
    const connecting = deferred<typeof plugin>()
    const limit = vi.spyOn(AbortSignal, 'timeout')
    try {
      const send = transcribeWith(
        {
          screen: () =>
            ({
              package: { manifest },
              connection: connecting.promise,
              workspaceId: 'fictional',
            }) as never,
        },
        {} as never,
        ID,
        join(f.root, 'one.webm'),
        new AbortController().signal,
      )
      expect(limit).not.toHaveBeenCalledWith(2_000)
      connecting.resolve(plugin)
      expect(await send).toEqual({ error: null })
      expect(plugin.asked).toHaveLength(1)
      expect(plugin.checked).toEqual([])
    } finally {
      limit.mockRestore()
    }
  })

  it('brings the plugin’s own sentence, cut when no message could hold it', async () => {
    let error = 'Add your fictional key in Settings → Plugins.'
    const f = await connected((_, response) => json(response, 400, { error }))
    expect(await f.send()).toEqual({ error })
    error = 'fictional trouble '.repeat(2_000)
    const cut = ((await f.send()) as { error: string }).error
    expect(cut).toMatch(/^fictional trouble .*…$/)
    expect(cut.length).toBeLessThanOrEqual(300)
    await f.lineStands()
  })

  it.each([
    ['an answer without a text', 200, { words: 'other' }],
    ['a failure without a sentence', 500, {}],
  ])('refuses %s', async (_, status, body) => {
    const f = await connected((_request, response) => json(response, status, body))
    await expect(f.send()).rejects.toThrow()
    await f.lineStands()
  })

  it('serves several workspaces at once over one plugin, and cancels only its own', async () => {
    const waiting = new Map<string, ServerResponse>()
    const f = await connected((_request, response) => {
      waiting.set(f.plugin.asked.at(-1)!.file, response)
    })
    const clients = [f.client, await f.workspace(), await f.workspace()]
    const signals = clients.map(() => new AbortController())
    const files = clients.map((_, at) => join(f.root, `workspace-${at}.webm`))
    const sent = clients.map((client, at) =>
      client.transcribe!(ID, files[at]!, signals[at]!.signal).then(
        () => 'text',
        () => 'cancelled',
      ),
    )
    await expect.poll(() => waiting.size).toBe(3)
    signals[1]!.abort()
    expect(await sent[1]).toBe('cancelled')
    for (const at of [2, 0]) json(waiting.get(files[at]!)!, 200, { text: `words ${at}` })
    expect(await Promise.all(sent)).toEqual(['text', 'cancelled', 'text'])
    expect(await readFile(files[0]! + '.txt', 'utf8')).toBe('words 0')
    expect(await readFile(files[2]! + '.txt', 'utf8')).toBe('words 2')
    for (const client of clients) expect(await client.catalogue()).toMatchObject([{ id: ID }])
  })

  it('leaves the line free for Settings and Cancel while four recordings wait on a slow engine', async () => {
    const f = await connected(() => {})
    const waiting = Array.from({ length: 4 }, () => {
      const cancelled = new AbortController()
      return { cancelled, sent: f.client.transcribe!(ID, f.file, cancelled.signal) }
    })
    await expect.poll(() => f.plugin.asked.length).toBe(4)
    await f.lineStands()
    for (const { cancelled } of waiting) cancelled.abort()
    for (const { sent } of waiting) await expect(sent).rejects.toThrow()
    await f.lineStands()
  })

  it('ends the request to the plugin when the person cancels', async () => {
    const closed = deferred<void>()
    const began = deferred<void>()
    const f = await connected((_, response) => {
      response.on('close', () => closed.resolve())
      began.resolve()
    })
    const sent = f.send()
    await began.promise
    f.signal.abort()
    await expect(sent).rejects.toThrow()
    await closed.promise
    await f.lineStands()
  })
})
