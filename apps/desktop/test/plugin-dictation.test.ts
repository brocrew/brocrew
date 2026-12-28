import { afterEach, describe, expect, it } from 'vitest'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import {
  dictationNote,
  dictationPlugins,
  transcribe,
  transcribeWith,
} from '../src/main/plugins/lifecycle/dictation'
import { PluginLifecycleController } from '../src/main/plugins/lifecycle/controller'
import { servePersonPluginControl } from '../src/main/plugins/lifecycle/person-control'
import { connectPluginSettings } from '../src/main/plugins/lifecycle/settings-client'
import { pluginSha256 } from '../src/main/plugins/package-digests'
import { parsePluginManifest, type PluginManifest } from '../src/main/plugins/package-schema'
import {
  cleanupLifecycleFixtures,
  deferred,
  fixture,
  projection,
} from './plugin-lifecycle-fixtures'
import { packageFixture } from './plugin-package-fixtures'

const ID = 'fictional-speech'
const NOTE = 'Recordings go to a fictional service, which forgets them.'
const closers: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close()
  await cleanupLifecycleFixtures()
})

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

/** A plugin's own server on this computer, which answers a recording with `answer`. */
async function pluginServer(answer: (request: IncomingMessage, response: ServerResponse) => void) {
  const asked: { url?: string; authorization?: string; file: string }[] = []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => (body += String(part)))
    request.on('end', () => {
      asked.push({
        url: request.url,
        authorization: request.headers.authorization,
        file: (JSON.parse(body) as { file: string }).file,
      })
      answer(request, response)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(resolve)
      }),
  )
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  return { asked, admin: () => ({ url, headers: { Authorization: 'Bearer fictional' } }) }
}
const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify(body))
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
  const plugin = await pluginServer(() => {})
  await expect(
    transcribe(
      Promise.resolve(plugin),
      join(f.root, 'one.webm'),
      new AbortController().signal,
      'fictional',
      50,
    ),
  ).rejects.toThrow()
  expect(plugin.asked).toHaveLength(1)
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
  async function connected(answer: Parameters<typeof pluginServer>[0]) {
    const f = await fixture({}, ID)
    const plugin = await pluginServer(answer)
    const pkg = packageFixture({ manifest: speaking(f.pkg.manifest) })
    const start = f.opts.runtime.start.bind(f.opts.runtime)
    const controller = await PluginLifecycleController.open({
      ...f.opts,
      catalogue: { bytes: pkg.bytes },
      names: { [ID]: 'Fictional Speech' },
      download: async () => pkg.archive,
      runtime: {
        ...f.opts.runtime,
        start: async (spec) => {
          const run = await start(spec)
          return { ...run, ready: async () => ({ ...(await run.ready()), admin: plugin.admin }) }
        },
      },
    })
    const handle = await controller.attach(projection().sink)
    const digest = pkg.release.archive.sha256
    const bytes = pluginSha256(pkg.bytes)
    const prepared = await controller.prepareMutation(handle, 'install', ID, digest, bytes)
    await controller.installPrepared(handle, ID, prepared)
    await controller.detach(handle)
    const bridge = await servePersonPluginControl({
      root: f.root,
      key: 'c'.repeat(64),
      controller,
      read: async () => ({}),
    })
    closers.push(() => bridge.close())
    /** One workspace's app, attached to the plugin host all of them share. */
    const workspace = async () => {
      const client = await connectPluginSettings({
        path: bridge.path,
        personKey: 'c'.repeat(64),
        root: f.root,
        target: f.opts.target,
        catalogue: { bytes: pkg.bytes },
        projection: projection().sink,
        propose() {},
      })
      closers.push(() => client.close())
      return client
    }
    const client = await workspace()
    const file = join(f.root, 'one.webm')
    await writeFile(file, 'fictional sound')
    const signal = new AbortController()
    return {
      plugin,
      client,
      workspace,
      root: f.root,
      file,
      signal,
      send: () => client.transcribe!(ID, file, signal.signal),
      /** Settings still reaches the plugins over the same line. */
      lineStands: async () => expect(await client.catalogue()).toMatchObject([{ id: ID }]),
    }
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
