import './helpers/runtimes-with-no-host'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AgentToolset } from '../src/agent-tools'
import { ClaudeRuntime, type ClaudeQuery } from '../src/claude/claude-runtime'
import { AsyncQueue } from '../src/internal/async-queue'
import { commandParams, has, inTurn } from './helpers/fake-codex-transport'

/**
 * In Ask mode no BroCrew tool asks a person first, on Claude or on Codex: giving work, an
 * interrupt and a message that stops a turn included. A command or a file change still asks, on
 * both, by the provider's own rule.
 */

class FakeQuery implements ClaudeQuery {
  private readonly messages = new AsyncQueue<SDKMessage>()
  async interrupt(): Promise<unknown> {
    return undefined
  }
  close(): void {}
  [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return this.messages[Symbol.asyncIterator]()
  }
}

function toolset(called: string[]): AgentToolset {
  return {
    server: 'brobot',
    tools: ['give_work', 'interrupt_agent', 'message_agent', 'reply_to_parent'].map((name) => ({
      name,
      description: name,
      input: { agent: z.string().optional(), interrupt: z.boolean().optional() },
      call: async () => {
        called.push(name)
        return { text: 'ok' }
      },
    })),
  }
}

const CALLS = [
  ['give_work', {}],
  ['interrupt_agent', { agent: 'W1.2' }],
  ['message_agent', { agent: 'W1.2', interrupt: true }],
  ['message_agent', { agent: 'W1.2' }],
  ['reply_to_parent', {}],
] as const

describe('no BroCrew tool asks first in Ask mode, and both providers agree', () => {
  it('on Claude, every BroCrew call is allowed and a command or a file change is left to the CLI’s ask', async () => {
    let captured: Parameters<ConstructorParameters<typeof ClaudeRuntime>[0]>[0] | undefined
    const runtime = new ClaudeRuntime(
      (params) => {
        captured = params
        return new FakeQuery()
      },
      async () => true,
    )
    const handle = await runtime.start({
      cwd: '/tmp/x',
      providerHome: '/tmp/x/home',
      agentTools: toolset([]),
      approvalMode: 'ask',
    })
    const guard = captured?.options.hooks?.PreToolUse?.[0]?.hooks?.[0]
    if (guard === undefined) throw new Error('no PreToolUse hook')
    const decide = async (tool: string, input: unknown): Promise<string> => {
      const out = (await guard(
        {
          hook_event_name: 'PreToolUse',
          tool_name: tool,
          tool_input: input,
          tool_use_id: 'tu',
        } as never,
        'tu',
        { signal: new AbortController().signal },
      )) as { hookSpecificOutput?: { permissionDecision?: string } }
      return out.hookSpecificOutput?.permissionDecision ?? 'left to the CLI'
    }
    for (const [tool, input] of CALLS) {
      expect(await decide(`mcp__brobot__${tool}`, input), `${tool} ${JSON.stringify(input)}`).toBe(
        'allow',
      )
    }
    expect(await decide('Bash', { command: 'rm -f a.txt' })).toBe('left to the CLI')
    expect(await decide('Write', { file_path: '/tmp/x/a.txt', content: 'x' })).toBe(
      'left to the CLI',
    )
    await handle.close()
  })

  it('on Codex, every BroCrew call runs with no card and a command or a file change raises one', async () => {
    const called: string[] = []
    const { transport, handle, events } = await inTurn(toolset(called), 'ask')
    for (const [index, [tool, input]] of CALLS.entries()) {
      transport.serverRequest(index + 1, 'item/tool/call', {
        callId: `c${index}`,
        namespace: 'brobot',
        tool,
        arguments: input,
      })
    }
    await vi.waitFor(() => expect(transport.responses).toHaveLength(CALLS.length))
    expect(called).toEqual(CALLS.map(([tool]) => tool))
    expect(events.filter((event) => event.type === 'permission_request')).toEqual([])

    const turnId = transport.lastTurnId
    transport.serverRequest(50, 'item/commandExecution/requestApproval', {
      ...commandParams,
      turnId,
    })
    await vi.waitFor(has(events, (e) => e.type === 'permission_request' && e.id === 'number:50'))
    transport.serverRequest(51, 'item/fileChange/requestApproval', {
      threadId: 'th_1',
      turnId,
      itemId: 'it_2',
      startedAtMs: 0,
      reason: 'apply patch',
    })
    await vi.waitFor(has(events, (e) => e.type === 'permission_request' && e.id === 'number:51'))
    await handle.close()
  })
})
