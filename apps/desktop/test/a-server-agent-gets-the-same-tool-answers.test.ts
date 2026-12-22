import { PassThrough } from 'node:stream'
import { afterEach, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CallToolResultSchema, ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { createRemoteRuntime, turnOperations } from '@brobot2/runtime/remote'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { AgentToolset } from '@brobot2/runtime'
import { openOwnTools } from '../../../packages/runtime/src/remote/tools'
import { declaredToolsetOf } from '../../../packages/runtime/src/tool-inventory'
import { agentToolsFor, type AgentToolHost } from '../src/main/runtime/agent-tools'
import { codexAround } from './lib/a-codex-runtime-around'

/**
 * An agent behind a host, on a server or on this Mac, calls the same BroCrew tools as an agent the
 * app serves itself: the listing it reads and every answer it gets, to right and wrong arguments
 * alike, are the ones it would get here.
 */

const links: RemoteLink[] = []
const closes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closes.splice(0).reverse()) await close()
  for (const link of links.splice(0)) link.close()
})

/** Each handler answers with the arguments it was given, so equal answers mean equal arguments. */
function echoing(toolset: AgentToolset): AgentToolset {
  return {
    ...toolset,
    tools: toolset.tools.map((tool) => ({
      ...tool,
      call: async (args) => ({
        text: JSON.stringify(args, (_key, value: unknown) =>
          typeof value === 'symbol' ? 'missing' : value,
        ),
      }),
    })),
  }
}

async function served(toolset: AgentToolset) {
  // Behind a host the tools are at its route; the app serving them itself opens their endpoint.
  const own = toolset.atHost ? undefined : openOwnTools(toolset)
  const url = (await toolset.atHost?.()) ?? (await own!.route()).url
  const client = new Client({ name: 'fictional-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url)))
  closes.push(async () => {
    await client.close()
    own?.dispose()
  })
  // What a provider reads is the JSON on the wire.
  const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
  return {
    list: async () =>
      wire(await client.request({ method: 'tools/list' }, ListToolsResultSchema)) as {
        tools: { name: string; inputSchema: Record<string, unknown> }[]
      },
    call: async (name: string, args: Record<string, unknown> | undefined) =>
      wire(
        await client.request(
          { method: 'tools/call', params: { name, arguments: args } },
          CallToolResultSchema,
        ),
      ),
  }
}

/** Where the host runs: on a server, or on this Mac beside the app. */
const HOSTS = [
  ['on a server', false],
  ["on this Mac's host", true],
] as const

/** The same tools offered to a fictional agent behind a host, as that host's agent receives them. */
async function behindAHost(
  toolset: AgentToolset,
  onTheAppsMachine: boolean,
): Promise<AgentToolset> {
  const outbound = new PassThrough()
  const inbound = new PassThrough()
  const mac = new RemoteLink(inbound, outbound)
  const server = new RemoteLink(outbound, inbound)
  links.push(mac, server)
  const fake = new FakeRuntime('codex')
  let received: AgentToolset | undefined
  turnOperations({
    runtimeFor: () =>
      codexAround(fake, async (options) => {
        received = options.agentTools
        return fake.start(options)
      }),
    onTheAppsMachine,
  }).bind(server)
  const session = await createRemoteRuntime('codex', mac, { onTheAppsMachine }).start({
    cwd: '/srv/fictional-work',
    providerHome: '/srv/fictional-home',
    agentTools: toolset,
  })
  closes.push(() => session.close())
  return received!
}

/** The inputs each tool is given: none, an empty one, an unknown word in every choice, wrong types, an unknown field. */
function inputsFor(schema: Record<string, unknown>): (Record<string, unknown> | undefined)[] {
  const properties = (schema['properties'] ?? {}) as Record<string, Record<string, unknown>>
  const unknownWords: Record<string, unknown> = {}
  const wrongTypes: Record<string, unknown> = {}
  for (const [name, property] of Object.entries(properties)) {
    if (Array.isArray(property['enum'])) unknownWords[name] = 'not-a-member'
    wrongTypes[name] = 12345
  }
  return [undefined, {}, unknownWords, wrongTypes, { extra_field: 'x' }]
}

it.each(HOSTS)(
  'lists every tool and answers every argument %s as the app serving them itself does',
  async (_where, onTheAppsMachine) => {
    const tools = echoing(agentToolsFor({} as AgentToolHost, 'fictional-conversation'))
    const here = await served(tools)
    const there = await served(await behindAHost(tools, onTheAppsMachine))
    const listedHere = await here.list()
    const listedThere = await there.list()
    const differing: string[] = []
    for (const listed of listedHere.tools) {
      const remote = listedThere.tools.find((one) => one.name === listed.name)
      if (JSON.stringify(remote) !== JSON.stringify(listed))
        differing.push(`${listed.name}: listing`)
      for (const args of inputsFor(listed.inputSchema)) {
        const answerHere = await here.call(listed.name, args)
        const answerThere = await there.call(listed.name, args)
        if (JSON.stringify(answerThere) !== JSON.stringify(answerHere))
          differing.push(`${listed.name}: ${JSON.stringify(args) ?? 'no arguments'}`)
      }
    }
    expect(listedHere.tools).toHaveLength(36)
    expect(listedThere.tools.map((one) => one.name)).toEqual(
      listedHere.tools.map((one) => one.name),
    )
    expect(differing).toEqual([])
  },
)

it.each(HOSTS)(
  'says what the agent %s was given as the app serving them itself says',
  async (_where, onTheAppsMachine) => {
    const tools = agentToolsFor({} as AgentToolHost, 'fictional-conversation')
    expect(declaredToolsetOf(await behindAHost(tools, onTheAppsMachine))).toEqual(
      declaredToolsetOf(tools),
    )
  },
)
