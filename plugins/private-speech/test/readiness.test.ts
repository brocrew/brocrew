import { expect, it, vi } from 'vitest'
import { downloadServer, plugin, token } from './fixture.js'

const hearing = {
  ready: false,
  reason: 'Download speech to text first, in Settings → Plugins → Private Speech.',
}
const speaking = {
  ready: false,
  reason: 'Download the voices first, in Settings → Plugins → Private Speech.',
}
async function setup(speaks = true) {
  const source = await downloadServer()
  const one = await plugin({
    engine: { ...source.engine, id: 'hearing-test' },
    voiceEngine: { ...source.engine, id: 'speaking-test' },
    speaks,
  })
  return { ...one, source, read: async () => (await one.get('/v1/speech-readiness')).json() }
}

it('reports each downloaded part independently and refreshes after deletion', async () => {
  const one = await setup()
  expect(await one.read()).toEqual({ dictation: hearing, speaking })
  expect(one.source.asked).toEqual([])
  expect(one.program.notes()).toEqual([])
  await one.act('download', { part: 'speech' })
  await one.until('ready', 'speech')
  expect(await one.read()).toEqual({ dictation: { ready: true }, speaking })
  await one.act('download', { part: 'voices' })
  await one.until('ready', 'voices')
  expect(await one.read()).toEqual({ dictation: { ready: true }, speaking: { ready: true } })
  await one.act('delete', { part: 'speech' })
  expect(await one.read()).toEqual({ dictation: hearing, speaking: { ready: true } })
  const asked = [...one.source.asked]
  await one.act('delete', { part: 'voices' })
  expect(await one.read()).toEqual({ dictation: hearing, speaking })
  expect(one.source.asked).toEqual(asked)
})

it('reports an incomplete download and never fetches or starts an engine to answer', async () => {
  const one = await setup()
  one.source.faults.hangAfter = 1000
  await one.act('download', { part: 'speech' })
  await one.until('downloading', 'speech')
  await vi.waitFor(() => expect(one.source.asked).toHaveLength(1))
  const asked = [...one.source.asked]
  expect(await one.read()).toEqual({
    dictation: { ready: false, reason: 'Private Speech is still downloading.' },
    speaking,
  })
  expect(one.source.asked).toEqual(asked)
  expect(one.program.notes()).toEqual([])
})

it('leaves out speaking where the package does not offer it', async () => {
  const one = await setup(false)
  expect(await one.read()).toEqual({ dictation: hearing })
})

it('allows only the app admin channel to read setup', async () => {
  const one = await setup()
  for (const credential of [null, token])
    expect((await one.get('/v1/speech-readiness', credential)).status).toBe(401)
  expect(one.source.asked).toEqual([])
  expect(one.program.notes()).toEqual([])
})
