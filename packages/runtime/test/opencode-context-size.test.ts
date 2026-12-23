import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentToolset } from '../src/index'
import { prepareLaunch, type PreparedLaunch } from '../src/opencode/launch'
import { MODEL_LOAD_WAIT_MS } from '../src/opencode/model-limits'

type Row = Record<string, unknown>

let home: string
let server: Server
let root: string
/** The rows of `/v1/models`, what `/api/show` says of each, and what `/api/ps` says once loaded. */
let rows: Row[]
let shows: Record<string, Row>
let loaded: Row[]
/** Every request in order, a load with its model. */
let asked: string[]
/** Routes that answer an error, and ones that never answer. */
let failing: string[]
let silent: string[]
/** Loads whose caller went away before the answer. */
let left: number
const launches: PreparedLaunch[] = []

const shown = (most: number, more: Row = {}): Row => ({
  capabilities: ['completion', 'tools'],
  model_info: { 'fictional.context_length': most },
  ...more,
})

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'opencode-size-'))
  rows = [{ id: 'rye' }, { id: 'oat' }]
  shows = { rye: shown(262_144), oat: shown(8_192) }
  loaded = []
  asked = []
  failing = []
  silent = []
  left = 0
  let isLoaded = false
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      const { model } = JSON.parse(body || '{}') as { model?: string }
      const route = request.url!.replace(/^\/(v1|api)\//, '')
      asked.push(model && route === 'generate' ? `load ${model}` : route)
      if (silent.includes(route)) {
        response.on('close', () => (left += 1))
        return
      }
      if (failing.includes(route)) {
        response.writeHead(500).end()
        return
      }
      if (route === 'generate') isLoaded = true
      const answer = {
        models: { data: rows },
        ps: { models: isLoaded ? loaded : [] },
        show: shows[model ?? ''],
        generate: { done_reason: 'load' },
      }[route]
      response.writeHead(answer ? 200 : 404).end(JSON.stringify(answer ?? {}))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  root = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`
})
afterEach(async () => {
  for (const launch of launches.splice(0)) await launch.close()
  server.closeAllConnections()
  server.close()
  await rm(home, { recursive: true, force: true })
})

/** The context OpenCode is told of each model at a start on `model`. */
async function told(
  model: string,
  apiKey?: string,
  more: { systemHint?: string; agentTools?: AgentToolset } = {},
) {
  const launch = await prepareLaunch(
    { baseUrl: `${root}/v1`, ...(apiKey && { apiKey }) },
    { providerHome: home, model, ...more },
    home,
    async () => ({ text: 'unused' }),
  )
  launches.push(launch)
  const config = JSON.parse(launch.launch.env['OPENCODE_CONFIG_CONTENT']!) as {
    providers: Record<string, { models: Record<string, { limit?: { context: number } }> }>
  }
  return Object.fromEntries(
    Object.entries(config.providers['brocrew']!.models).map(([id, row]) => [
      id,
      row.limit?.context,
    ]),
  )
}

it('tells OpenCode the context Ollama runs the model with, once it is loaded', async () => {
  loaded = [{ name: 'rye', context_length: 64_000 }]
  expect(await told('rye')).toEqual({ rye: 64_000, oat: 8_192 })
  expect(asked.indexOf('load rye')).toBeGreaterThan(-1)
  expect(asked.indexOf('load rye')).toBeLessThan(asked.indexOf('ps'))
  expect(asked).not.toContain('load oat')
})

it('finds a model named without its tag, among others that are loaded', async () => {
  rows = [{ id: 'oat' }]
  loaded = [
    { name: 'oat', context_length: 2_048 },
    { name: 'rye:latest', context_length: 64_000 },
  ]
  expect((await told('rye'))['rye']).toBe(64_000)
})

it('gives another model its own setting, whatever the asked one runs with', async () => {
  shows['oat'] = shown(262_144, { parameters: 'temperature 1\nnum_ctx              131072' })
  loaded = [{ name: 'rye', context_length: 4_096 }]
  expect(await told('rye')).toEqual({ rye: 4_096, oat: 131_072 })
})

it.each([
  ['its own setting', shown(262_144, { parameters: 'num_ctx 131072' }), 131_072],
  ['its own maximum', shown(8_192), 8_192],
])('does not give another model what the asked one gets from %s', async (_, rye, context) => {
  shows = { rye, oat: shown(262_144) }
  loaded = [{ name: 'rye', context_length: context }]
  expect(await told('rye')).toEqual({ rye: context, oat: undefined })
})

it('uses the model’s own maximum on the engine that does not keep to the setting', async () => {
  shows['rye'] = shown(262_144, { details: { runner: 'mlx' } })
  loaded = [{ name: 'rye', context_length: 4_096 }]
  expect((await told('rye'))['rye']).toBe(262_144)
})

it('says nothing of a context Ollama does not report', async () => {
  expect(await told('rye')).toEqual({ rye: undefined, oat: undefined })
})

it('asks a server that is not Ollama to load nothing', async () => {
  rows = [{ id: 'rye', max_model_len: 32_768 }]
  shows = {}
  expect(await told('rye')).toEqual({ rye: 32_768 })
  expect(asked).toEqual(['models', 'show'])
})

it.each(['generate', 'ps'])('starts without a size when %s fails', async (route) => {
  failing = [route]
  loaded = [{ name: 'rye', context_length: 64_000 }]
  expect(await told('rye')).toEqual({ rye: undefined, oat: undefined })
})

it('starts after a minute of loading, and leaves the model loading', async () => {
  silent = ['generate']
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const start = told('rye')
    await vi.waitFor(() => expect(asked).toContain('load rye'))
    expect(asked).not.toContain('ps')
    await vi.advanceTimersByTimeAsync(MODEL_LOAD_WAIT_MS)
    expect(await start).toEqual({ rye: undefined, oat: undefined })
    expect(left).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it.each(['context_length', 'context_window', 'max_model_len'])(
  'reads what an endpoint with a key says in %s, and asks it nothing of Ollama’s',
  async (name) => {
    rows = [{ id: 'rye', [name]: 1_048_576 }]
    expect(await told('rye', 'made-up-key')).toEqual({ rye: 1_048_576 })
    expect(asked).toEqual(['models'])
  },
)

/** At least 5,000 tokens of instructions, or of tools. */
const words = 'Rye and oat. '.repeat(2_000)
const bakery: AgentToolset = {
  server: 'bakery',
  atHost: () => Promise.resolve('http://127.0.0.1:9/bakery'),
  tools: Array.from({ length: 50 }, (_, at) => ({
    name: `bake_${String(at)}`,
    description: words.slice(0, 510),
    input: {},
    call: () => Promise.resolve({ text: 'baked' }),
  })),
}

it.each([
  ['instructions', { systemHint: words }],
  ['tools', { agentTools: bakery }],
])('refuses a model whose context does not hold the %s', async (_, more) => {
  loaded = [{ name: 'rye', context_length: 4_096, runner: 'llamacpp' }]
  await expect(told('rye', undefined, more)).rejects.toMatchObject({
    said: 'Too little context for BroCrew. Raise Ollama’s context to 64,000+ or choose another model.',
    isOurWords: true,
  })
})

it.each([
  ['holds them, though only just', { context_length: 6_000, runner: 'llamacpp' }],
  ['is not reported', { runner: 'llamacpp' }],
  ['is a setting its engine does not keep to', { context_length: 4_096, runner: 'mlx' }],
  ['is on an engine that is not named', { context_length: 4_096 }],
])('starts when the context %s, whatever its details say', async (_, row) => {
  loaded = [{ name: 'rye', ...row }]
  shows['rye'] = { capabilities: ['completion', 'tools'] }
  await expect(told('rye', undefined, { systemHint: words })).resolves.toHaveProperty('rye')
})
