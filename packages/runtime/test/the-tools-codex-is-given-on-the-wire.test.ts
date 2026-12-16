import { describe, expect, it, vi } from 'vitest'
import type { RuntimeEvent } from '../src/index'
import { z } from 'zod'
import type { AgentToolset } from '../src/agent-tools'
import {
  FakeTransport,
  collect,
  okThread,
  inTurn,
  resumeCodexOn,
} from './helpers/fake-codex-transport'

/**
 * 🔴 **348 · the five tools on the wire** — declared on `thread/start`, called back as
 * `item/tool/call`, and gated by the session's approval mode exactly as the Claude adapter gates
 * the same five.
 */
describe('348 · dynamic tools, on the wire', () => {
  /** One tool, recording what it was handed, so "it did not run" is assertable. */
  function tools(): { set: AgentToolset; calls: Record<string, unknown>[] } {
    const calls: Record<string, unknown>[] = []
    return {
      calls,
      set: {
        server: 'brobot',
        instructions: 'reach the app',
        tools: [
          {
            name: 'spawn_agent',
            description: 'Create another agent.',
            input: { profile_slug: z.string() },
            call: async (args) => {
              calls.push(args)
              return { text: 'spawned sess_9', structured: { outcome: 'ok' } }
            },
          },
          // Two verbs: one that once kept its card, beside one whose rails were always the gate.
          {
            name: 'reply_to_parent',
            description: 'Answer the conversation that gave you the work.',
            input: { task_id: z.string() },
            call: async (args) => {
              calls.push(args)
              return { text: 'replied', structured: { outcome: 'ok' } }
            },
          },
        ],
      },
    }
  }

  const started = (transport: FakeTransport) =>
    transport.requests.find((one) => one.method === 'thread/start')?.params as
      Record<string, unknown> | undefined

  function toolCall(
    transport: FakeTransport,
    tool: string,
    args: Record<string, unknown>,
    rpc = 7,
    callId = 'c1',
  ): void {
    transport.serverRequest(rpc, 'item/tool/call', {
      callId,
      namespace: 'brobot',
      tool,
      arguments: args,
    })
  }

  it('thread/start declares current MCP tools, and no toolset declares no server', async () => {
    const withTools = await inTurn(tools().set)
    const config = started(withTools.transport)?.['config'] as {
      mcp_servers: Record<string, unknown>
    }
    expect(config.mcp_servers).toHaveProperty('brobot')
    expect(started(withTools.transport)).not.toHaveProperty('dynamicTools')
    await withTools.handle.close()

    // ⚠️ The paired negative — an absent toolset must not become an empty declaration, which would
    // put a catalogue in the child's prompt that lists nothing.
    const without = await inTurn(undefined)
    expect(started(without.transport)).not.toHaveProperty('dynamicTools')
    expect(started(without.transport)?.['config']).not.toHaveProperty('mcp_servers.brobot')
    await without.handle.close()
  })

  // This event records the current declaration, separately from native discovery.
  it('⛔ publishes what was DECLARED and says the provider reports nothing', async () => {
    const { transport, handle, events } = await inTurn(tools().set)
    await vi.waitFor(() => expect(events.some((e) => e.type === 'tool_inventory')).toBe(true))
    const event = events.find((e) => e.type === 'tool_inventory')
    expect(event?.published, 'the declaration is not a discovery receipt').toBeNull()
    expect(event?.declared?.server).toBe('brobot')
    expect(event?.declared?.tools.map((tool) => tool.name)).toEqual([
      'spawn_agent',
      'reply_to_parent',
    ])
    expect(event?.declared?.tools[0]?.parameters).toEqual([
      { name: 'profile_slug', type: 'string', required: true },
    ])
    expect(event?.naming).toEqual({ prefix: 'mcp__', separator: '__' })
    expect(event?.source).toBe('thread/start')
    expect((started(transport)?.['config'] as { mcp_servers: object }).mcp_servers).toHaveProperty(
      'brobot',
    )
    expect(started(transport)).not.toHaveProperty('dynamicTools')
    await handle.close()
  })

  it('⛔ …and a session with NO toolset publishes `declared: null`, not an empty one', async () => {
    // The paired negative: without it, "declared names our server" is a string found in an event.
    const { handle, events } = await inTurn(undefined)
    await vi.waitFor(() => expect(events.some((e) => e.type === 'tool_inventory')).toBe(true))
    const event = events.find((e) => e.type === 'tool_inventory')
    expect(event?.declared).toBeNull()
    expect(event?.published).toBeNull()
    await handle.close()
  })

  it('🔴 a RESUMED thread still states its inventory, and says which moment it is', async () => {
    // ⛔ **The resume path sends no `dynamicTools` — there is no field for it** — but the toolset is
    // still held by the handle and still answers `item/tool/call`. A reopened conversation that
    // published nothing would read as a conversation whose tools had gone.
    const transport = new FakeTransport()
    transport.onRequest('thread/resume', () => okThread('th_1'))
    const handle = await resumeCodexOn(transport, { agentTools: tools().set })
    const events: RuntimeEvent[] = []
    void collect(handle, events)
    await vi.waitFor(() => expect(events.some((e) => e.type === 'tool_inventory')).toBe(true))
    const event = events.find((e) => e.type === 'tool_inventory')
    expect(event?.declared?.tools.map((tool) => tool.name)).toEqual([
      'spawn_agent',
      'reply_to_parent',
    ])
    expect(event?.published).toBeNull()
    // ⚑ **The `source` is the one thing that differs from a start**, and it is what tells a reader
    // that this statement came from a reopen rather than from a fresh declaration.
    expect(event?.source).toBe('thread/resume')
    await handle.close()
  })

  it('thread/resume supplies current MCP tools without replacing legacy dynamic state', async () => {
    const transport = new FakeTransport()
    transport.onRequest('thread/resume', () => okThread('th_1'))
    const handle = await resumeCodexOn(transport, { agentTools: tools().set })
    const resumed = transport.requests.find((one) => one.method === 'thread/resume')?.params
    // ⛔ `ThreadResumeParams` has no such field; `probe:codex-dynamic-tools` arm D measured a second
    // app-server process resuming a thread and rebuilding the same inventory. This negative is
    // paired with the positive above, so it cannot pass over a params object that carries nothing.
    expect(resumed).not.toHaveProperty('dynamicTools')
    expect(resumed).toHaveProperty('cwd', '/tmp/x')
    expect((resumed as { config: { mcp_servers: object } }).config.mcp_servers).toHaveProperty(
      'brobot',
    )
    await handle.close()
  })

  it('🔴 a RESUMED session answers a tool call — the toolset is carried, not re-declared', async () => {
    // ⛔ **`ProviderRuntimeContext.agentTools`: *"forgetting it on a resume is how a spawned agent
    // silently loses its tools"*.** The app-server remembers the DECLARATION, so the child still
    // sees five tools after a resume — it does not remember how to CALL them, and a resume that
    // dropped this object would rebuild an inventory nothing on this side could answer.
    const { set, calls } = tools()
    const transport = new FakeTransport()
    transport.onRequest('thread/resume', () => ({
      ...okThread('th_1'),
      approvalPolicy: 'never',
      approvalsReviewer: 'user',
      sandbox: { type: 'dangerFullAccess' },
    }))
    const handle = await resumeCodexOn(transport, { agentTools: set, approvalMode: 'auto' })
    const events: RuntimeEvent[] = []
    void collect(handle, events)
    await handle.send('go')
    await vi.waitFor(() =>
      expect(events.filter((e) => e.type === 'status').at(-1)?.state).toBe('working'),
    )
    toolCall(transport, 'spawn_agent', { profile_slug: 'worker' })
    await vi.waitFor(() => expect(transport.responses).toHaveLength(1))
    expect(calls).toEqual([{ profile_slug: 'worker' }])
    expect((transport.responses[0]!.result as { success: boolean }).success).toBe(true)
    await handle.close()
  })

  it('⛔ in auto, a tool call runs and is answered with the tool’s own result — no card', async () => {
    const { set, calls } = tools()
    const { transport, handle, events } = await inTurn(set, 'auto')
    toolCall(transport, 'spawn_agent', { profile_slug: 'worker' })
    await vi.waitFor(() => expect(transport.responses).toHaveLength(1))
    expect(calls).toEqual([{ profile_slug: 'worker' }])
    const answer = transport.responses[0]!.result as { success: boolean; contentItems: unknown[] }
    expect(answer.success).toBe(true)
    expect(JSON.stringify(answer.contentItems)).toContain('spawned sess_9')
    // ⚑ …and no permission card, which is the Claude adapter's `auto` behaviour in Codex's spelling.
    expect(events.filter((e) => e.type === 'permission_request')).toEqual([])
    await handle.close()
  })

  /**
   * 🔴 **486 · this app's own verbs are gated by rails, not by a card** (HO-031 §2.4), and since
   * 15 Dec 2026 none of them keeps a card.
   *
   * ⛔ **THIS adapter is the second enforcer.** ⚠️ A verb free on one provider and carded on the
   * other would be the same app with two answers to *does this need a human*.
   */
  it('🔴 in ask, every verb of the toolset runs with NO card', async () => {
    const { set, calls } = tools()
    const { transport, handle, events } = await inTurn(set, 'ask')
    toolCall(transport, 'reply_to_parent', { task_id: 'task_1' })
    await vi.waitFor(() => expect(transport.responses).toHaveLength(1))
    toolCall(transport, 'spawn_agent', { profile_slug: 'worker' }, 8, 'c2')
    await vi.waitFor(() => expect(transport.responses).toHaveLength(2))
    // ⛔ **Both RAN**, and nobody was asked anything.
    expect(calls).toEqual([{ task_id: 'task_1' }, { profile_slug: 'worker' }])
    for (const response of transport.responses) {
      expect((response.result as { success: boolean }).success).toBe(true)
    }
    expect(events.filter((e) => e.type === 'permission_request')).toEqual([])
    await handle.close()
  })

  it('⛔ a tool this session does not offer is refused, and nobody is asked', async () => {
    // ⚠️ **The lookup is the SESSION'S own toolset**, so a name nobody declared runs nothing.
    const { set, calls } = tools()
    const { transport, handle, events } = await inTurn(set, 'ask')
    toolCall(transport, 'a_verb_this_session_never_declared', {})
    await vi.waitFor(() => expect(transport.responses).toHaveLength(1))
    expect(calls).toEqual([])
    expect((transport.responses[0]!.result as { success: boolean }).success).toBe(false)
    expect(events.filter((e) => e.type === 'permission_request')).toEqual([])
    await handle.close()
  })

  it.each([
    [
      'give_work',
      {
        profile: 'worker',
        to: 'new',
        conversation_title: 'New work',
        title: 'Task',
        brief: 'Work',
        definition_of_done: 'Done',
      },
    ],
    [
      'give_work',
      { profile: 'worker', to: 'W1.2', title: 'Task', brief: 'Work', definition_of_done: 'Done' },
    ],
    ['interrupt_agent', { agent: 'W1.2', reason: 'Pause this work' }],
    ['message_agent', { agent: 'W1.2', text: 'Stop and read this', interrupt: true }],
    ['message_agent', { agent: 'W1.2', text: 'A note' }],
    ['message_agent', { agent: 'W1.2', text: 'A note', interrupt: 'true' }],
  ] as const)('in ask, %s with %j reaches its handler without an app card', async (name, args) => {
    const call = vi.fn(async () => ({ text: 'handled' }))
    const { transport, handle, events } = await inTurn(
      {
        server: 'brobot',
        tools: [
          {
            name,
            description: 'Coordinate work in this app.',
            input: {},
            call,
          },
        ],
      },
      'ask',
    )
    toolCall(transport, name, args, 7, 'coordination')
    await vi.waitFor(() => expect(call).toHaveBeenCalledExactlyOnceWith(args))
    expect(events.filter((event) => event.type === 'permission_request')).toEqual([])
    await vi.waitFor(() => expect(transport.responses).toHaveLength(1))
    expect(transport.responses[0]!.result).toMatchObject({ success: true })
    await handle.close()
  })

  it('🔴 a tool call for a FOREIGN thread never reaches the toolset', async () => {
    const { set, calls } = tools()
    const { transport, handle } = await inTurn(set, 'auto')
    transport.serverRequestRaw(7, 'item/tool/call', {
      threadId: 'somebody_elses_thread',
      turnId: transport.lastTurnId,
      callId: 'c1',
      namespace: 'brobot',
      tool: 'spawn_agent',
      arguments: { profile_slug: 'worker' },
    })
    await vi.waitFor(() => expect(transport.responses).toHaveLength(1))
    expect(calls).toEqual([])
    expect((transport.responses[0]!.result as { success: boolean }).success).toBe(false)
    await handle.close()
  })
})
