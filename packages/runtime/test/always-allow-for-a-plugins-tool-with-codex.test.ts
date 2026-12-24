import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RuntimeEvent } from '../src/index'
import { forgetToolApproval, keptToolApprovals } from '../src/codex/kept-tool-approvals'
import { ready } from './fixtures/plugin-readiness'
import {
  FakeTransport,
  collect,
  firstOfType,
  has,
  okThread,
  resumeCodexOn,
  startCodexOn,
} from './helpers/fake-codex-transport'

/**
 * A person presses *Always allow* on a plugin's tool. A plugin's address and key are new at every
 * launch, so the rule belongs to the plugin: until this test it was looked for among the servers a
 * person connected, was found nowhere, and the question stayed open with the agent waiting.
 */

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'fictional-plugin-always-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const CHROME = 'plugin-chrome'
const launchedAt = (port: number, name = CHROME) => ({
  name,
  url: `http://127.0.0.1:${String(port)}/mcp`,
  capability: String(port % 10).repeat(64),
})

/** The tools Codex is told to run without asking, by server, at a launch with these plugins. */
async function unasked(launch: 'start' | 'resume', ...plugins: ReturnType<typeof launchedAt>[]) {
  const transport = new FakeTransport()
  const options = { providerHome: home, managedPluginMcp: plugins }
  transport.onRequest('thread/resume', () => okThread('th_1'))
  const handle =
    launch === 'start'
      ? await startCodexOn(transport, okThread('th_1'), options)
      : await resumeCodexOn(transport, options)
  const sent = transport.requests.find((one) => one.method === `thread/${launch}`)?.params as {
    config: { mcp_servers: Record<string, { url: string; tools?: unknown }> }
  }
  const grants = handle.blanketGrants
  await handle.close()
  return {
    grants,
    tools: Object.fromEntries(
      Object.entries(sent.config.mcp_servers).map(([name, one]) => [name, one.tools]),
    ),
  }
}

async function pressAlwaysAllow() {
  const transport = new FakeTransport()
  transport.onRequest('mcpServerStatus/list', () => ready(CHROME))
  const handle = await startCodexOn(transport, okThread('th_1'), {
    providerHome: home,
    managedPluginMcp: [launchedAt(8101)],
  })
  const events: RuntimeEvent[] = []
  const consumer = collect(handle, events)
  await handle.send('open the page')
  await vi.waitFor(() => expect(transport.lastTurnId).toBeTruthy())
  const given = { url: 'https://bakery.example' }
  transport.notification('item/started', {
    threadId: 'th_1',
    turnId: transport.lastTurnId,
    item: {
      type: 'mcpToolCall',
      id: 'call_1',
      server: CHROME,
      tool: 'open_tab',
      status: 'inProgress',
      arguments: given,
    },
  })
  transport.serverRequest(1, 'mcpServer/elicitation/request', {
    serverName: CHROME,
    mode: 'form',
    _meta: {
      codex_approval_kind: 'mcp_tool_call',
      tool_name: 'open_tab',
      persist: ['session', 'always'],
      tool_params: given,
    },
    message: `Allow the ${CHROME} MCP server to run tool "open_tab"?`,
    requestedSchema: { type: 'object', properties: {} },
  })
  await vi.waitFor(has(events, (event) => event.type === 'permission_request'))
  expect(firstOfType(events, 'permission_request').scope.availableDecisions).toContain(
    'allow_always',
  )
  await handle.respondPermission('number:1', { outcome: 'allow_always' })
  const answers = transport.responses
  await handle.close()
  await consumer
  return answers
}

it('lets the call run, and keeps that one tool for every later launch of the plugin', async () => {
  expect(await pressAlwaysAllow()).toEqual([
    { id: 1, result: { action: 'accept', content: {}, _meta: { persist: 'always' } } },
  ])
  const others = [launchedAt(9202), launchedAt(9203, 'plugin-whatsapp')]
  for (const launch of ['start', 'resume'] as const)
    expect(await unasked(launch, ...others)).toEqual({
      grants: ['mcp__plugin-chrome__open_tab'],
      tools: {
        'plugin-chrome': { open_tab: { approval_mode: 'approve' } },
        'plugin-whatsapp': undefined,
      },
    })
})

it('keeps neither the address nor the key of the launch it was pressed in', async () => {
  await pressAlwaysAllow()
  const file = readFileSync(join(home, 'brobot-kept-tool-approvals.json'), 'utf8')
  expect(file).not.toContain('8101')
  expect(file).not.toContain(launchedAt(8101).capability)
})

it('asks again once the rule is removed', async () => {
  await pressAlwaysAllow()
  const [kept] = keptToolApprovals(home)
  forgetToolApproval(home, kept!)
  expect(await unasked('start', launchedAt(9202))).toEqual({
    grants: [],
    tools: { 'plugin-chrome': undefined },
  })
})
