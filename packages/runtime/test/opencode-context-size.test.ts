import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { prepareLaunch, type PreparedLaunch } from '../src/opencode/launch'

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
  let isLoaded = false
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      const { model } = JSON.parse(body || '{}') as { model?: string }
      const route = request.url!.replace(/^\/(v1|api)\//, '')
      asked.push(model && route === 'generate' ? `load ${model}` : route)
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
  server.close()
  await rm(home, { recursive: true, force: true })
})

/** The context OpenCode is told of each model at a start on `model`. */
async function told(model: string, apiKey?: string) {
  const launch = await prepareLaunch(
    { baseUrl: `${root}/v1`, ...(apiKey && { apiKey }) },
    { providerHome: home, model },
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

it('uses a smaller setting of a model’s own, and finds a model named without its tag', async () => {
  rows = [{ id: 'rye:latest' }, { id: 'oat' }]
  shows = {
    rye: shown(262_144),
    'rye:latest': shown(262_144),
    oat: shown(262_144, { parameters: 'temperature 1\nnum_ctx                        16384' }),
  }
  loaded = [{ name: 'rye:latest', context_length: 64_000 }]
  expect(await told('rye')).toEqual({ 'rye:latest': 64_000, oat: 16_384, rye: 64_000 })
})

it('uses the model’s own maximum on the engine that does not keep to the setting', async () => {
  shows['rye'] = shown(262_144, { details: { runner: 'mlx' } })
  loaded = [{ name: 'rye', context_length: 4_096 }]
  expect((await told('rye'))['rye']).toBe(262_144)
})

it('says nothing of a context Ollama does not report', async () => {
  expect(await told('rye')).toEqual({ rye: undefined, oat: undefined })
})

it.each(['context_length', 'context_window', 'max_model_len'])(
  'reads what an endpoint with a key says in %s, and asks it nothing of Ollama’s',
  async (name) => {
    rows = [{ id: 'rye', [name]: 1_048_576 }]
    expect(await told('rye', 'made-up-key')).toEqual({ rye: 1_048_576 })
    expect(asked).toEqual(['models'])
  },
)
