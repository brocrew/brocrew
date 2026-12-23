import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { OpencodeRuntime } from '../src/opencode'
import type { SessionHandle, StartOptions } from '../src/runtime'
import { ScriptedAcp, type Frame } from './helpers/scripted-opencode-acp'

const LEVELS = ['low', 'high', 'max']
const effort = { supported_levels: LEVELS, default_level: 'high' }

let home: string
let endpoint: Server
let baseUrl: string
/** The rows of the endpoint's model list. */
let rows: Frame[]
const handles: SessionHandle[] = []

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'opencode-effort-'))
  rows = [{ id: 'small-model', effort }, { id: 'other-model' }]
  endpoint = createServer((_, response) => response.end(JSON.stringify({ data: rows })))
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  const { port } = endpoint.address() as { port: number }
  baseUrl = `http://127.0.0.1:${String(port)}/v1`
})
afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.close()
  endpoint.close()
  await rm(home, { recursive: true, force: true })
})

const runtimeOver = (acp: ScriptedAcp) =>
  new OpencodeRuntime('/opt/opencode', { baseUrl, apiKey: 'own-key' }, (launch) => {
    acp.launch = launch
    return acp
  })
const listed = () => runtimeOver(new ScriptedAcp()).listModels({ providerHome: home })

async function started(more: Partial<StartOptions> = {}, levels: Record<string, string[]> = {}) {
  const acp = new ScriptedAcp()
  acp.levels = levels
  const handle = await runtimeOver(acp).start({
    providerHome: home,
    cwd: '/work',
    model: 'small-model',
    ...more,
  })
  handles.push(handle)
  /** One turn, and what was asked of the program for it, in order. */
  const turn = async (): Promise<string[]> => {
    const from = acp.requests.length
    await handle.send('go')
    acp.prompt!.resolve({ stopReason: 'end_turn' })
    await vi.waitFor(() => expect(handle.status()).toBe('idle'))
    return acp.requests
      .slice(from)
      .map(({ method, params }) =>
        method === 'session/set_config_option'
          ? `${String(params['configId'])}=${String(params['value'])}`
          : method,
      )
  }
  return { acp, handle, turn }
}

/** What the config written for the program says of each model's reasoning. */
const declared = (acp: ScriptedAcp) => {
  const config = JSON.parse(acp.launch!.env['OPENCODE_CONFIG_CONTENT']!) as {
    providers: Record<string, { models: Record<string, { capabilities: { reasoning: unknown } }> }>
  }
  return Object.fromEntries(
    Object.entries(config.providers['brocrew']!.models).map(([id, { capabilities }]) => [
      id,
      capabilities.reasoning,
    ]),
  )
}

it('lists the levels and default an endpoint reports, and nothing where it reports none', async () => {
  const [small, other] = await listed()
  expect(small?.efforts?.map((level) => level.id)).toEqual(LEVELS)
  expect(small?.defaultEffort).toBe('high')
  expect(other).toEqual({ id: 'other-model', label: 'other-model' })
})

it.each([
  ['no list', { default_level: 'high' }],
  ['an empty list', { supported_levels: [] }],
  ['a list of anything but names', { supported_levels: [3, null] }],
  ['text', 'high'],
])('lists no levels when the endpoint sends %s', async (_, sent) => {
  rows = [{ id: 'small-model', effort: sent }]
  expect(await listed()).toEqual([{ id: 'small-model', label: 'small-model', isDefault: true }])
})

it('leaves out a default that is not one of the levels', async () => {
  rows = [{ id: 'small-model', effort: { ...effort, default_level: 'extreme' } }]
  const [small] = await listed()
  expect(small?.efforts).toHaveLength(3)
  expect(small).not.toHaveProperty('defaultEffort')
})

it('declares the levels to OpenCode, and tells it not to make up any for the others', async () => {
  const { acp } = await started()
  expect(declared(acp)).toEqual({
    'small-model': { supported: true, effort: LEVELS },
    'other-model': { supported: true },
  })
})

it('declares every level for a model the list leaves out, as the picker offers them', async () => {
  const { acp } = await started({ model: 'added-model' })
  expect(declared(acp)['added-model']).toEqual({ supported: true, effort: LEVELS })
})

it('sets the level before each prompt that needs it, a model switch included', async () => {
  const { handle, turn } = await started(
    { reasoningEffort: 'low' },
    { 'brocrew/small-model': LEVELS, 'brocrew/other-model': LEVELS },
  )
  expect(handle.agentInfo).toMatchObject({ reasoningEffort: 'low', reasoningEffortReported: true })
  expect(await turn()).toEqual(['session/prompt'])

  await handle.setReasoningEffort('max')
  expect(await turn()).toEqual(['effort=max', 'session/prompt'])

  // OpenCode starts a newly picked model at its default, so the same level is set again.
  await handle.setModel('other-model')
  expect(await turn()).toEqual(['model=brocrew/other-model', 'effort=max', 'session/prompt'])
  expect(handle.agentInfo?.reasoningEffort).toBe('max')
})

it('does not say a level is in effect that the model does not offer', async () => {
  const { handle, turn } = await started(
    { reasoningEffort: 'extreme' },
    { 'brocrew/small-model': LEVELS },
  )
  expect(await turn()).toEqual(['session/prompt'])
  expect(handle.agentInfo).not.toHaveProperty('reasoningEffort')
  expect(handle.settings.reasoningEffort).toEqual({ effective: undefined, requested: 'extreme' })

  await handle.setReasoningEffort('low')
  expect(await turn()).toEqual(['effort=low', 'session/prompt'])
  expect(handle.settings.reasoningEffort).toEqual({ effective: 'low', requested: 'low' })

  // The program keeps sending the level it holds, so that one is still in effect.
  await handle.setReasoningEffort('extreme')
  expect(await turn()).toEqual(['session/prompt'])
  expect(handle.settings.reasoningEffort).toEqual({ effective: 'low', requested: 'extreme' })
})
