import { afterEach, describe, expect, it } from 'vitest'
import type { ServerResponse } from 'node:http'
import type { SpeakingPhase } from '../src/shared/speaking'
import { speak, speakingNote, speakWith } from '../src/main/plugins/lifecycle/speaking'
import { parsePluginManifest, type PluginManifest } from '../src/main/plugins/package-schema'
import { deferred, fixture } from './plugin-lifecycle-fixtures'
import {
  cleanupSpeechPlugins,
  connectedPlugin,
  json,
  type PluginAnswer,
} from './speech-plugin-fixtures'

const ID = 'fictional-voice'
const NOTE = 'Text goes to a fictional service, which forgets it.'
const AGENT = { slug: 'fictional-baker', name: 'Mira' }
const HOOK = { id: 'aloud', kind: 'speech.speak', api: 1, optional: true, inputs: [] }
afterEach(cleanupSpeechPlugins)

/** The fixture's package as a plugin that speaks. */
function voiced(manifest: PluginManifest, change: Record<string, unknown> = {}): PluginManifest {
  const ui = { ...manifest.ui, texts: [{ id: 'read-aloud-note', text: NOTE }] }
  const executor = { kind: 'node', entry: manifest.server!.entry }
  const whole = { ...manifest, format: 2, authors: ['brocrew'], executor, ui, hooks: [HOOK] }
  return parsePluginManifest(Buffer.from(JSON.stringify({ ...whole, ...change })))
}
const lines = (response: ServerResponse, ...said: unknown[]) => {
  for (const one of said) response.write(JSON.stringify(one) + '\n')
}

it('is offered with the sentence of its own, and not without one or in a later version', async () => {
  const { manifest } = (await fixture()).pkg
  expect(speakingNote(voiced(manifest))).toBe(NOTE)
  expect(speakingNote(voiced(manifest, { ui: { ...manifest.ui, texts: [] } }))).toBeNull()
  expect(speakingNote(voiced(manifest, { hooks: [{ ...HOOK, api: 2 }] }))).toBeNull()
})

it('says that a plugin that is not running was given nothing', async () => {
  const { signal } = new AbortController()
  const text = { file: 'fictional.txt', agent: AGENT }
  const notStarted = Promise.reject(new Error('fictional end'))
  expect(await speak(notStarted, text, signal, 'fictional', () => {})).toEqual({ off: true })
  const controller = {
    screen: () => {
      throw new Error('fictional: not running')
    },
  }
  expect(await speakWith(controller, {} as never, ID, text, signal, () => {})).toEqual({
    off: true,
  })
})

describe('a text over the line to the plugins', () => {
  async function connected(answer: PluginAnswer, readiness?: PluginAnswer) {
    const f = await connectedPlugin(ID, voiced, answer, readiness)
    const phases: SpeakingPhase[] = []
    const signal = new AbortController()
    const send = () =>
      f.client.speak!(ID, '/fictional/text.txt', AGENT, signal.signal, (now) => phases.push(now))
    return { ...f, phases, signal, send }
  }

  it('tells how far it is while it is read, and that it was played to the end', async () => {
    const answering = deferred<ServerResponse>()
    const f = await connected((_, response) => {
      response.writeHead(200)
      lines(response, { state: 'waiting' })
      answering.resolve(response)
    })
    const sent = f.send()
    const response = await answering.promise
    await expect.poll(() => f.phases).toEqual(['waiting'])
    // A line can arrive in two parts.
    response.write('{"state":"pla')
    response.write('ying"}\n')
    await expect.poll(() => f.phases).toEqual(['waiting', 'playing'])
    lines(response, { state: 'played' })
    response.end()
    expect(await sent).toEqual({ error: null })
    expect(f.plugin.asked).toEqual([
      {
        url: '/v1/speak',
        authorization: 'Bearer fictional',
        file: '/fictional/text.txt',
        agent: AGENT,
      },
    ])
    await f.lineStands()
  })

  it.each([
    ['before it begins', (r: ServerResponse) => json(r, 400, { error: 'Add a fictional key.' })],
    [
      'while it is read',
      (r: ServerResponse) => {
        lines(r, { state: 'playing' }, { error: 'Add a fictional key.' })
        r.end()
      },
    ],
  ])('brings the plugin’s own sentence %s', async (_, answer) => {
    const f = await connected((_request, response) => answer(response))
    expect(await f.send()).toEqual({ error: 'Add a fictional key.' })
    await f.lineStands()
  })

  it('ends a text whose plugin answers something else, and keeps the other plugins going', async () => {
    const closed = deferred<void>()
    const f = await connected((_, response) => {
      response.on('close', () => closed.resolve())
      response.write('fictional trouble\n')
    })
    await expect(f.send()).rejects.toThrow()
    await closed.promise
    await f.lineStands()
  })

  it('refuses an answer that ends without saying how it went', async () => {
    const f = await connected((_, response) => {
      lines(response, { state: 'playing' })
      response.end()
    })
    await expect(f.send()).rejects.toThrow()
    await f.lineStands()
  })

  it('ends the request to the plugin when the person stops it', async () => {
    const closed = deferred<void>()
    const f = await connected((_, response) => {
      response.on('close', () => closed.resolve())
      lines(response, { state: 'playing' })
    })
    const sent = f.send()
    await expect.poll(() => f.phases).toEqual(['playing'])
    f.signal.abort()
    await expect(sent).rejects.toThrow()
    await closed.promise
    await f.lineStands()
  })

  it('lists readiness by direction and keeps speech action errors on the normal path', async () => {
    const reason = 'Choose a fictional voice first.'
    const f = await connected(
      (_, response) => json(response, 400, { error: reason }),
      (_, response) =>
        json(response, 200, { dictation: { ready: true }, speaking: { ready: false, reason } }),
    )
    expect(await f.client.speakingPlugins!()).toMatchObject({
      complete: true,
      plugins: [{ id: ID, unavailable: reason }],
    })
    expect(await f.send()).toEqual({ error: reason })
    expect(f.plugin.asked).toHaveLength(1)
    expect(f.plugin.checked).toHaveLength(1)
    expect(f.phases).toEqual([])
  })

  it('reports a positive speaking setup check without starting playback', async () => {
    let ready = false
    const f = await connected(
      (_, response) => json(response, 500, {}),
      (_, response) =>
        json(response, 200, {
          dictation: { ready: true },
          ...(ready && { speaking: { ready: true } }),
        }),
    )
    const plugin = { id: ID, name: 'Fictional Speech', note: NOTE }
    expect((await f.client.speakingPlugins!()).plugins).toEqual([plugin])
    ready = true
    expect((await f.client.speakingPlugins!()).plugins).toEqual([{ ...plugin, ready: true }])
    expect(f.plugin.asked).toEqual([])
  })

  it('lists a legacy plugin from its declaration when readiness is unsupported', async () => {
    const f = await connected((_request, response) => json(response, 404, {}))
    expect(await f.client.speakingPlugins!()).toEqual({
      complete: true,
      installed: [ID],
      plugins: [{ id: ID, name: 'Fictional Speech', note: NOTE }],
    })
    expect(f.plugin.asked).toEqual([])
    expect(f.plugin.checked).toHaveLength(1)
  })
})
