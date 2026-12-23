import { randomUUID } from 'node:crypto'
import {
  withManagedPluginAttachments,
  type AgentRuntime,
  type StartOptions,
} from '@brobot2/runtime'
import { beforeEach, expect, it, vi } from 'vitest'
import { WorkspacePluginAttachments } from '../src/main/plugins/attachments'
import {
  createRouteAdmissionTrace,
  recordRouteAdmissionTrace,
  type RouteAdmissionEvent,
} from '../src/main/plugins/route-admission-trace'

const written = vi.hoisted(() => [] as Record<string, unknown>[])
vi.mock('../src/main/logging/log', async (original) => ({
  ...(await original<typeof import('../src/main/logging/log')>()),
  logInfo: (_part: string, message: string, facts: Record<string, unknown>) =>
    void written.push({ message, ...facts }),
}))
beforeEach(() => void written.splice(0))

const PLUGINS = ['fern', 'moss', 'reed']
const server = (plugin: string) => ({
  name: `plugin-${plugin}`,
  url: `http://127.0.0.1:81${String(PLUGINS.indexOf(plugin) + 10)}/mcp`,
  capability: 'a'.repeat(64),
  pluginId: plugin,
})

/** A fictional agent given three plugins, whose provider says of each what `found` names. */
async function anAgent(found: (plugin: string) => 'discovered' | 'unavailable' | 'silent') {
  let served = PLUGINS
  let failing = false
  let steps = 0
  const owner = {
    recordTrace: (event: RouteAdmissionEvent) => {
      steps += 1
      recordRouteAdmissionTrace(event)
    },
    agentRoutes: vi.fn(async (input: { incarnation: string; release?: boolean }) => {
      // What the plugin service traces for each read, as it does beside the app.
      const trace = createRouteAdmissionTrace(owner.recordTrace)({ source: input.incarnation })
      trace.emit(input.release ? 'release-received' : 'source-refresh')
      if (failing) throw new Error('The fictional service is gone.')
      const servers = input.release ? [] : served.map(server)
      return {
        format: 2 as const,
        value: { format: 2, servers, pending: [], none: [], unknown: false },
      }
    }),
  }
  const start = async (options: StartOptions) => {
    for (const { name, pluginId } of (options.managedPluginMcp ?? []) as ReturnType<
      typeof server
    >[]) {
      const outcome = found(pluginId)
      if (outcome !== 'silent')
        options.observeManagedPlugins?.({
          server: name,
          tools: outcome === 'discovered' ? ['echo'] : [],
          outcome,
        })
    }
    return {
      status: () => 'idle',
      events: async function* () {},
      send: async () => {},
      refreshManagedPlugins: async () => {},
      close: async () => {},
    }
  }
  const runtime = withManagedPluginAttachments(
    { provider: 'codex', start } as unknown as AgentRuntime,
    new WorkspacePluginAttachments(owner, randomUUID()).agent([]),
  )
  const handle = await runtime.start({
    cwd: '/fictional/work',
    providerHome: '/fictional/home',
  })
  return {
    handle,
    steps: () => steps,
    serve: (plugins: string[]) => (served = plugins),
    failReads: () => (failing = true),
  }
}

it('an agent whose plugins all work leaves one line, naming them, however much it is used', async () => {
  const agent = await anAgent(() => 'discovered')
  for (const text of ['One.', 'Two.', 'Three.']) await agent.handle.send(text)
  await agent.handle.close()
  expect(written).toEqual([
    expect.objectContaining({
      message: 'launch-attachment',
      stage: 'initial-read',
      outcome: 'configured',
      launch: expect.any(String),
      plugins: PLUGINS,
      pending: [],
      off: [],
    }),
  ])
  expect(agent.steps()).toBeGreaterThan(20)
})

it('a plugin that goes away without an error leaves one more line, naming those that are left', async () => {
  const agent = await anAgent(() => 'discovered')
  await agent.handle.send('One.')
  agent.serve(['fern', 'reed'])
  for (const text of ['Two.', 'Three.']) await agent.handle.send(text)
  expect(written.map(({ stage, plugins }) => [stage, plugins])).toEqual([
    ['initial-read', PLUGINS],
    ['before-send-read', ['fern', 'reed']],
  ])
  await agent.handle.close()
})

it('a plugin the provider cannot use is named, with what the provider said', async () => {
  const agent = await anAgent((plugin) => (plugin === 'moss' ? 'unavailable' : 'discovered'))
  await agent.handle.close()
  expect(written.slice(1)).toEqual([
    expect.objectContaining({
      message: 'launch-discovery',
      plugin: 'moss',
      server: 'plugin-moss',
      outcome: 'unavailable',
    }),
  ])
})

it('a plugin the provider never spoke of, though it did of others, is named at the end', async () => {
  const agent = await anAgent((plugin) => (plugin === 'moss' ? 'silent' : 'discovered'))
  expect(written).toHaveLength(1)
  await agent.handle.close()
  expect(written.slice(1)).toEqual([
    expect.objectContaining({
      message: 'launch-discovery',
      server: 'plugin-moss',
      outcome: 'unknown',
      launch: written[0]!['launch'],
    }),
  ])
})

it('a provider that speaks of no plugin leaves no such line', async () => {
  const agent = await anAgent(() => 'silent')
  await agent.handle.close()
  expect(written).toHaveLength(1)
})

it('a read that fails says so with its stage, and for each plugin, each time', async () => {
  const agent = await anAgent(() => 'discovered')
  agent.failReads()
  await agent.handle.send('One.')
  await agent.handle.send('Two.')
  const failed = { stage: 'before-send-read', outcome: 'failed', failureStage: 'attachment-read' }
  const oneRead = [
    expect.objectContaining({ ...failed, plugins: PLUGINS }),
    ...PLUGINS.map((plugin) => expect.objectContaining({ ...failed, plugin })),
  ]
  expect(written.slice(1)).toEqual([...oneRead, ...oneRead])
})

it.each([
  ['http-bearer-refused', { condition: 'bearer' }],
  ['http-broker-refused', { condition: 'broker-discovery', error: 'broker-unauthorized' }],
] as const)('a refused call (%s) is written with its route and its reason', (event, why) => {
  const trace = createRouteAdmissionTrace(recordRouteAdmissionTrace)({
    plugin: 'fern',
    route: 'http://127.0.0.1:8110/mcp',
  })
  for (const routine of ['route-issued', 'route-configured', 'route-close-start'] as const)
    trace.emit(routine)
  trace.emit(event, why, 'fictional-request')
  expect(written).toEqual([
    expect.objectContaining({
      message: event,
      plugin: 'fern',
      route: 'http://127.0.0.1:8110/mcp',
      ...why,
    }),
  ])
})
