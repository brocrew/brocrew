import { PassThrough } from 'node:stream'
import { afterEach, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { CallToolResultSchema, ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { createRemoteRuntime, turnOperations } from '@brobot2/runtime/remote'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { AgentToolset } from '@brobot2/runtime'
import { claudeMcpServersFor } from '../../../packages/runtime/src/claude/agent-tools'
import { declaredToolsetOf } from '../../../packages/runtime/src/tool-inventory'
import { agentToolsFor, type AgentToolHost } from '../src/main/runtime/agent-tools'
import { codexAround } from './lib/a-codex-runtime-around'

/**
 * An agent on a server calls the same BroCrew tools as an agent on this Mac: the listing it reads
 * and every answer it gets, to right and wrong arguments alike, are the ones it would get here.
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
  const configured = claudeMcpServersFor(toolset)!
  const low = (
    configured[toolset.server] as unknown as {
      instance: { server: { connect(transport: unknown): Promise<void>; close(): Promise<void> } }
    }
  ).instance.server
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'fictional-agent', version: '1' })
  await low.connect(serverTransport)
  await client.connect(clientTransport, { timeout: 5000 })
  closes.push(async () => {
    await client.close()
    await low.close()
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

/** The same tools offered to a fictional agent on a server, as that server's agent receives them. */
async function onAServer(toolset: AgentToolset): Promise<AgentToolset> {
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
  }).bind(server)
  const session = await createRemoteRuntime('codex', mac).start({
    cwd: '/srv/fictional-work',
    providerHome: '/srv/fictional-home',
    agentTools: toolset,
  })
  closes.push(() => session.close())
  return received!
}

/** Chen's step 0 inputs: none, an empty one, an unknown word in every choice, wrong types, an unknown field. */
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

it('lists every tool and answers every argument as an agent on this Mac gets them', async () => {
  const tools = echoing(agentToolsFor({} as AgentToolHost, 'fictional-conversation'))
  const here = await served(tools)
  const there = await served(await onAServer(tools))
  const listedHere = await here.list()
  const listedThere = await there.list()
  const differing: string[] = []
  for (const listed of listedHere.tools) {
    const remote = listedThere.tools.find((one) => one.name === listed.name)
    if (JSON.stringify(remote) !== JSON.stringify(listed)) differing.push(`${listed.name}: listing`)
    for (const args of inputsFor(listed.inputSchema)) {
      const answerHere = await here.call(listed.name, args)
      const answerThere = await there.call(listed.name, args)
      if (JSON.stringify(answerThere) !== JSON.stringify(answerHere))
        differing.push(`${listed.name}: ${JSON.stringify(args) ?? 'no arguments'}`)
    }
  }
  expect(listedHere.tools).toHaveLength(34)
  expect(listedThere.tools.map((one) => one.name)).toEqual(listedHere.tools.map((one) => one.name))
  expect(differing).toEqual([])
})

it('says what the agent was given as it says for an agent on this Mac', async () => {
  const tools = agentToolsFor({} as AgentToolHost, 'fictional-conversation')
  expect(declaredToolsetOf(await onAServer(tools))).toEqual(declaredToolsetOf(tools))
})
