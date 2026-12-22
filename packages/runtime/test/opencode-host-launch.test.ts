import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentHost } from '../src/host'
import { prepareLaunch, type PreparedLaunch } from '../src/opencode/launch'

let home: string
let endpoint: Server
let baseUrl: string
const launches: PreparedLaunch[] = []
const requested = vi.fn()

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'opencode-host-'))
  requested.mockReset()
  endpoint = createServer((request, response) => {
    requested(request.url)
    response.end(JSON.stringify({ data: [{ id: 'first-model' }, { id: 'chosen-model' }] }))
  })
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  const address = endpoint.address() as { port: number }
  baseUrl = `http://127.0.0.1:${String(address.port)}/v1`
})

afterEach(async () => {
  for (const launch of launches.splice(0)) await launch.close()
  await new Promise<void>((resolve) => endpoint.close(() => resolve()))
  await rm(home, { recursive: true, force: true })
})

it('refuses a launch without a named model before reading the endpoint', async () => {
  await expect(
    prepareLaunch({ baseUrl }, { providerHome: home }, home, async () => ({ text: 'unused' })).then(
      (launch) => {
        launches.push(launch)
        return 'launched'
      },
    ),
  ).rejects.toThrow(/model/i)
  expect(requested).not.toHaveBeenCalled()
})

it('uses the tool route its host supplied and the explicitly named second model', async () => {
  const atHost = vi.fn(async () => 'http://127.0.0.1:19373/mcp')
  const launch = await prepareLaunch(
    { baseUrl },
    {
      providerHome: home,
      model: 'chosen-model',
      agentTools: { server: 'tools', tools: [], atHost },
    },
    home,
    async () => ({ text: 'unused' }),
  )
  launches.push(launch)
  const config = JSON.parse(launch.launch.env['OPENCODE_CONFIG_CONTENT']!)
  expect(config.model).toBe('brocrew/chosen-model')
  expect(config.mcp.servers.tools.url).toBe('http://127.0.0.1:19373/mcp')
  expect(atHost).toHaveBeenCalledOnce()
})

it('builds the endpoint runtime through the existing common host', async () => {
  const runtime = agentHost({ opencode: { command: () => '/fictional/opencode' } }).runtimeFor(
    'opencode',
    { baseUrl },
  )
  await expect(runtime.listModels({ providerHome: home })).resolves.toMatchObject([
    { id: 'first-model' },
    { id: 'chosen-model' },
  ])
  expect(runtime.provider).toBe('opencode')
})

it('keeps an enrolled profile on its own GitHub helper environment', async () => {
  const config = join(home, 'brocrew-github-cli')
  await mkdir(config)
  const launch = await prepareLaunch(
    { baseUrl },
    { providerHome: home, model: 'chosen-model' },
    home,
    async () => ({ text: 'unused' }),
  )
  launches.push(launch)
  expect(launch.launch.env).toMatchObject({
    GH_CONFIG_DIR: config,
    GH_TOKEN: 'brocrew-agent-use-brocrew-pr',
    GITHUB_TOKEN: '',
  })
})
