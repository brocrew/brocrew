import './helpers/runtimes-with-no-host'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  permissionOutcomeSchema,
  type PermissionOutcome,
  type RuntimeEvent,
  type SessionHandle,
} from '../src/index'
import { OpencodeRuntime } from '../src/opencode'
import { CLI_SUGGESTS, firstOfType, has, startFake, toolOpts } from './fake-claude-query'
import { collect, FakeTransport, okThread, startCodexOn } from './helpers/fake-codex-transport'
import { heardFrom, permission, toolset } from './helpers/opencode-session'
import { ScriptedAcp } from './helpers/scripted-opencode-acp'

/**
 * What a question offers and what each answer sends to its provider, whole. How a question looks
 * may change; these may not change with it.
 */

type Sent = Partial<Record<PermissionOutcome, unknown>> & { offered: readonly string[] }

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'each-answer-'))
})
afterEach(() => rm(home, { recursive: true, force: true }))

/** Every file an answer left behind, with what it says. */
async function saved(): Promise<Record<string, string>> {
  const files = (await readdir(home, { recursive: true, withFileTypes: true })).filter((one) =>
    one.isFile(),
  )
  const said = files.map(async ({ parentPath, name }) => {
    const path = join(parentPath, name)
    return [relative(home, path).replaceAll('\\', '/'), await readFile(path, 'utf8')] as const
  })
  return Object.fromEntries(await Promise.all(said))
}

/** Each answer in a session of its own, with what it leaves in the agent's folder. */
async function eachAnswer(
  ask: () => Promise<{
    handle: Pick<SessionHandle, 'respondPermission'>
    id: string
    offered: readonly string[]
    sent: () => Promise<unknown>
    end: () => Promise<unknown>
  }>,
): Promise<Sent> {
  const all: Sent = { offered: [] }
  for (const outcome of permissionOutcomeSchema.options) {
    const { handle, id, offered, sent, end } = await ask()
    all.offered = offered
    const before = await saved()
    const answered = await handle.respondPermission(id, { outcome }).then(
      () => true,
      () => false,
    )
    const told = answered ? await sent() : 'refused'
    const after = await saved()
    const kept = Object.fromEntries(
      Object.entries(after).filter(([file, says]) => before[file] !== says),
    )
    all[outcome] = Object.keys(kept).length === 0 ? told : { told, kept }
    await end()
    for (const file of Object.keys(kept)) await rm(join(home, file))
  }
  return all
}

describe('Claude Code', () => {
  it.each<[string, string, Record<string, unknown>, PermissionUpdate[] | undefined]>([
    ['a command', 'Bash', { command: 'make build' }, CLI_SUGGESTS.make],
    ['a command in a folder somebody named', 'Bash', { command: 'make' }, CLI_SUGGESTS.make],
    ['a new file', 'Write', { file_path: '/tmp/x/f.txt', content: 'x' }, CLI_SUGGESTS.write],
    ['a file elsewhere', 'Read', { file_path: '/elsewhere/a.txt' }, CLI_SUGGESTS.readOutside],
    ['a web page', 'WebFetch', { url: 'https://example.com/a', prompt: 'What?' }, undefined],
    ['a server’s tool', 'mcp__mail__send', { to: 'Ines' }, undefined],
  ])('%s', async (kind, tool, input, suggestions) => {
    const sent = await eachAnswer(async () => {
      const { fq, handle, canUse, events, consumer } = await startFake({
        home,
        ...(kind.endsWith('named') ? {} : { agentFolder: home }),
      })
      const answer = canUse(tool, input, toolOpts('tu_1', suggestions))
      await vi.waitFor(has(events, (e) => e.type === 'permission_request'))
      const card = firstOfType(events, 'permission_request')
      return {
        handle,
        id: card.id,
        offered: card.scope.availableDecisions,
        sent: () => answer,
        end: async () => {
          await handle.close()
          fq.end()
          await consumer
        },
      }
    })
    expect(sent).toMatchSnapshot()
  })
})

describe('Codex', () => {
  const tool = {
    serverName: 'mail',
    mode: 'form',
    _meta: {
      codex_approval_kind: 'mcp_tool_call',
      tool_name: 'send',
      persist: ['session', 'always'],
      tool_params: { to: 'Ines' },
      tool_params_display: [{ name: 'to', value: 'Ines', display_name: 'to' }],
    },
    message: 'Allow the mail MCP server to run tool "send"?',
    requestedSchema: { type: 'object', properties: {} },
  }
  const amendment = ['git', 'commit']
  it.each<[string, string, Record<string, unknown>]>([
    [
      'a command',
      'item/commandExecution/requestApproval',
      {
        command: 'git commit',
        cwd: '/tmp/x',
        proposedExecpolicyAmendment: amendment,
        availableDecisions: [
          'accept',
          { acceptWithExecpolicyAmendment: { execpolicy_amendment: amendment } },
          'cancel',
        ],
      },
    ],
    [
      'a command, for the session too',
      'item/commandExecution/requestApproval',
      { command: 'ls', availableDecisions: ['accept', 'acceptForSession', 'decline', 'cancel'] },
    ],
    ['a change of files', 'item/fileChange/requestApproval', { itemId: 'it_1' }],
    ['a server’s tool', 'mcpServer/elicitation/request', tool],
  ])('%s', async (_, method, params) => {
    const sent = await eachAnswer(async () => {
      const transport = new FakeTransport()
      const handle = await startCodexOn(transport, okThread('th_1'), {
        providerHome: home,
        externalMcp: { servers: [{ name: 'mail', url: 'http://127.0.0.1:7723/mcp' }] },
      })
      const events: RuntimeEvent[] = []
      const consumer = collect(handle, events)
      await handle.send('go')
      await vi.waitFor(() =>
        expect(events.filter((e) => e.type === 'status').at(-1)?.state).toBe('working'),
      )
      transport.notification('item/started', {
        threadId: 'th_1',
        turnId: transport.lastTurnId,
        item: {
          type: 'mcpToolCall',
          id: 'call_1',
          server: 'mail',
          tool: 'send',
          status: 'inProgress',
          arguments: { to: 'Ines' },
        },
      })
      transport.serverRequest(7, method, params)
      await vi.waitFor(has(events, (e) => e.type === 'permission_request'))
      const card = firstOfType(events, 'permission_request')
      return {
        handle,
        id: card.id,
        offered: card.scope.availableDecisions,
        sent: async () => {
          await vi.waitFor(() => expect(transport.responses).toHaveLength(1))
          await new Promise((resolve) => setTimeout(resolve, 10))
          const stops = transport.requests.filter(({ method }) => method === 'turn/interrupt')
          return { answer: transport.responses[0], stops }
        },
        end: async () => {
          await handle.close()
          await consumer
        },
      }
    })
    expect(sent).toMatchSnapshot()
  })
})

describe('OpenCode', () => {
  let endpoint: Server
  beforeEach(async () => {
    endpoint = createServer((_, response) => response.end('{"data":[{"id":"small-model"}]}'))
    await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  })
  afterEach(() => {
    endpoint.close()
  })

  it.each<[string, Record<string, unknown>]>([
    ['a command', permission('shell', { command: 'ls' })],
    [
      'a change of files',
      {
        toolCall: {
          toolCallId: 't1',
          name: 'write',
          kind: 'edit',
          locations: [{ path: '/work/rye.txt' }],
        },
        options: permission('write').options,
      },
    ],
    ['a server’s tool', permission('brobot_unknown_tool', { loaves: 2 })],
  ])('%s', async (_, params) => {
    const baseUrl = `http://127.0.0.1:${String((endpoint.address() as { port: number }).port)}/v1`
    const sent = await eachAnswer(async () => {
      const acp = new ScriptedAcp()
      const key = { baseUrl, apiKey: 'own-key' }
      const handle = await new OpencodeRuntime('/opt/opencode', key, () => acp).start({
        providerHome: home,
        cwd: '/work',
        model: 'small-model',
        agentTools: toolset,
      })
      const { arrived } = heardFrom(handle)
      await handle.send('go')
      acp.ask(7, 'session/request_permission', params)
      const card = await arrived('permission_request')
      return {
        handle,
        id: card.id,
        offered: card.scope.availableDecisions,
        sent: async () => {
          await vi.waitFor(() => expect(acp.responses).toHaveLength(1))
          await new Promise((resolve) => setTimeout(resolve, 10))
          return { answer: acp.responses[0], alsoTold: acp.notified }
        },
        end: () => handle.close(),
      }
    })
    expect(sent).toMatchSnapshot()
  })
})
