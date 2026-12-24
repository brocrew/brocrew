import './helpers/runtimes-with-no-host'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OpencodeRuntime } from '../src/opencode'
import type { SessionHandle, StartOptions } from '../src/runtime'
import { heardFrom, permission, toolset } from './helpers/opencode-session'
import { ScriptedAcp } from './helpers/scripted-opencode-acp'

let home: string
let endpoint: Server
let session: SessionHandle | undefined

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'opencode-cards-'))
  endpoint = createServer((_, response) => response.end('{"data":[{"id":"small-model"}]}'))
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
})
afterEach(async () => {
  await session?.close()
  endpoint.close()
  await rm(home, { recursive: true, force: true })
})

async function started(more: Partial<StartOptions> = {}) {
  const acp = new ScriptedAcp()
  const baseUrl = `http://127.0.0.1:${String((endpoint.address() as { port: number }).port)}/v1`
  const asked = { providerHome: home, cwd: '/work', model: 'small-model', agentTools: toolset }
  const runtime = new OpencodeRuntime('/opt/opencode', { baseUrl, apiKey: 'own-key' }, () => acp)
  const handle = await runtime.start({ ...asked, ...more })
  session = handle
  return { acp, handle, ...heardFrom(handle) }
}

describe('an OpenCode permission request', () => {
  it('is a card in ask mode, and the answer selects OpenCode’s option', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.ask(7, 'session/request_permission', permission('shell', { command: 'rm -rf build' }))
    const card = await arrived('permission_request')
    expect(card).toMatchObject({ action: 'shell', detail: 'rm -rf build', kind: 'command' })
    expect(handle.status()).toBe('waiting_permission')
    await expect(handle.respondPermission(card.id, { outcome: 'allow_always' })).rejects.toThrow(
      'did not offer',
    )
    await handle.respondPermission(card.id, { outcome: 'allow' })
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([
        { id: 7, result: { outcome: { outcome: 'selected', optionId: 'once' } } },
      ]),
    )
    expect(handle.status()).toBe('working')
    await expect(handle.respondPermission(card.id, { outcome: 'allow' })).rejects.toThrow()
  })

  it('leaves registered BroCrew tools to their rails and cards an unknown tool', async () => {
    const { acp, handle, arrived, seen } = await started()
    await handle.send('go')
    acp.ask(1, 'session/request_permission', permission('brobot_list_tasks'))
    await vi.waitFor(() => expect(acp.responses).toHaveLength(1))
    expect(seen('permission_request')).toHaveLength(0)
    acp.ask(2, 'session/request_permission', permission('brobot_interrupt_agent'))
    await vi.waitFor(() => expect(acp.responses).toHaveLength(2))
    expect(seen('permission_request')).toHaveLength(0)
    acp.ask(3, 'session/request_permission', permission('brobot_unknown_tool'))
    expect(await arrived('permission_request')).toMatchObject({
      action: 'mcp__brobot__unknown_tool',
      mcpToolCall: { server: 'brobot', tool: 'unknown_tool' },
    })
  })

  it('shows a tool’s arguments and an edit’s new text', async () => {
    const { acp, handle, seen } = await started()
    await handle.send('go')
    acp.ask(1, 'session/request_permission', permission('brobot_unknown_tool', { loaves: 2 }))
    const content = [{ type: 'diff', path: '/work/rye.txt', newText: 'seeded' }]
    const toolCall = { toolCallId: 't2', name: 'write', kind: 'edit', content }
    acp.ask(2, 'session/request_permission', { toolCall, options: [] })
    await vi.waitFor(() => expect(seen('permission_request')).toHaveLength(2))
    const [tool, edit] = seen('permission_request')
    expect(tool!.mcpToolCall?.parameters).toEqual([{ name: 'loaves', value: '2' }])
    expect(edit!.detail).toBe('/work/rye.txt\nseeded')
  })

  it('lets the agent edit its own memory without a card, and nothing beside it', async () => {
    const { acp, handle, arrived, seen } = await started()
    await handle.send('go')
    const edit = (path: string) => ({
      toolCall: { toolCallId: 't1', name: 'write', kind: 'edit', locations: [{ path }] },
      options: [],
    })
    acp.ask(1, 'session/request_permission', edit(join(home, 'memory', 'MEMORY.md')))
    await vi.waitFor(() => expect(acp.responses).toHaveLength(1))
    expect(seen('permission_request')).toHaveLength(0)
    acp.ask(2, 'session/request_permission', edit(join(home, 'memory', '..', 'config', 'a')))
    expect(await arrived('permission_request')).toMatchObject({ kind: 'file', action: 'write' })
  })

  it('is answered once without a card in auto mode', async () => {
    const { acp, handle, seen } = await started({ approvalMode: 'auto' })
    await handle.send('go')
    acp.ask(3, 'session/request_permission', permission('shell', { command: 'ls' }))
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([
        { id: 3, result: { outcome: { outcome: 'selected', optionId: 'once' } } },
      ]),
    )
    expect(seen('permission_request')).toHaveLength(0)
  })
})

describe('an open OpenCode card', () => {
  it('is cancelled once by a stop, and by the person’s own cancel', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.ask(4, 'session/request_permission', permission('shell', { command: 'sleep 9' }))
    await arrived('permission_request')
    await handle.interrupt()
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([{ id: 4, result: { outcome: { outcome: 'cancelled' } } }]),
    )
    expect(acp.notified).toHaveLength(1)
    acp.prompt!.resolve({ stopReason: 'cancelled' })
    expect(await arrived('turn')).toMatchObject({ state: 'interrupted' })

    await handle.send('again')
    acp.ask(5, 'session/request_permission', permission('shell', { command: 'sleep 9' }))
    await vi.waitFor(async () => {
      await handle.respondPermission('permission-2', { outcome: 'cancel' })
    })
    await vi.waitFor(() => expect(acp.notified).toHaveLength(2))
  })

  it('closes without writing to the program it has stopped', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.ask(6, 'session/request_permission', permission('shell', { command: 'sleep 9' }))
    await arrived('permission_request')
    await handle.close()
    expect(handle.status()).toBe('ended')
    expect(acp.notified).toEqual([])
  })
})

describe('an OpenCode question', () => {
  it('asks the person and sends the choice back as form content', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    acp.ask(9, 'elicitation/create', {
      mode: 'form',
      message: 'Questions',
      requestedSchema: {
        type: 'object',
        properties: {
          q0: {
            type: 'string',
            title: 'Day',
            description: 'Which day?',
            oneOf: [{ const: 'Friday' }],
          },
          q0_custom: { type: 'string', title: 'Day (other)' },
        },
      },
    })
    const card = await arrived('user_input_request')
    expect(card.questions).toEqual([
      {
        id: 'q0',
        prompt: 'Which day?',
        header: 'Day',
        options: [{ label: 'Friday' }],
        allowOther: true,
      },
    ])
    await handle.respondUserInput(card.id, { kind: 'answer', answers: { q0: 'Monday' } })
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([
        { id: 9, result: { action: 'accept', content: { q0_custom: 'Monday' } } },
      ]),
    )
  })

  it('shows the choices by their titles, and answers with their values', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    const choices = [
      { const: 'allow', title: 'Allow search via Crumb' },
      { const: 'disable', title: 'Disable web search' },
    ]
    acp.ask(3, 'elicitation/create', {
      mode: 'form',
      message: 'Web Search',
      requestedSchema: {
        type: 'object',
        properties: {
          one: { type: 'string', oneOf: choices },
          many: { type: 'array', items: { anyOf: choices } },
        },
      },
    })
    const card = await arrived('user_input_request')
    const shown = [{ label: 'Allow search via Crumb' }, { label: 'Disable web search' }]
    expect(card.questions.map((question) => question.options)).toEqual([shown, shown])
    await handle.respondUserInput(card.id, {
      kind: 'answer',
      answers: { one: 'Disable web search', many: ['Allow search via Crumb'] },
    })
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([
        { id: 3, result: { action: 'accept', content: { one: 'disable', many: ['allow'] } } },
      ]),
    )
  })

  it('sends a number as a number, and cancels a question a stop leaves open', async () => {
    const { acp, handle, arrived } = await started()
    await handle.send('go')
    const ask = (id: number) =>
      acp.ask(id, 'elicitation/create', {
        mode: 'form',
        message: 'Questions',
        requestedSchema: { type: 'object', properties: { loaves: { type: 'integer' } } },
      })
    ask(1)
    const card = await arrived('user_input_request')
    await handle.respondUserInput(card.id, { kind: 'answer', answers: { loaves: '12' } })
    await vi.waitFor(() =>
      expect(acp.responses).toEqual([
        { id: 1, result: { action: 'accept', content: { loaves: 12 } } },
      ]),
    )
    ask(2)
    await vi.waitFor(() => expect(handle.status()).toBe('waiting_permission'))
    await handle.interrupt()
    await vi.waitFor(() => expect(acp.responses).toHaveLength(2))
    expect(acp.responses[1]).toEqual({ id: 2, result: { action: 'decline' } })
    acp.prompt!.resolve({ stopReason: 'cancelled' })
  })
})
