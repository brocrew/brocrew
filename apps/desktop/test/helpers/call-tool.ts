import { expect, vi } from 'vitest'
import type { AgentToolset } from '@brobot2/runtime'
import type { claudeMcpServersFor } from '../../../../packages/runtime/src/claude/agent-tools'
import {
  agentToolsFor,
  type AgentToolHost,
  type ToolName,
} from '../../src/main/runtime/agent-tools'

/** Calls one tool and returns its whole answer: the sentence and what it structures. */
export async function answerOn(
  toolset: AgentToolset,
  name: ToolName,
  args: Record<string, unknown> = {},
) {
  const tool = toolset.tools.find((one) => one.name === name)
  if (tool === undefined) throw new Error(`no such tool: ${name}`)
  return tool.call(args)
}

/** Calls one tool and returns its whole answer, with what it structured typed as a record. */
export async function wholeAnswerOn(
  toolset: AgentToolset,
  name: ToolName,
  args: Record<string, unknown> = {},
): Promise<{ structured: Record<string, unknown>; text: string }> {
  const answer = await answerOn(toolset, name, args)
  return { structured: answer.structured as Record<string, unknown>, text: answer.text }
}

/** Calls one tool and returns the sentence it answered in. */
export async function textOf(
  toolset: AgentToolset,
  name: ToolName,
  args: Record<string, unknown> = {},
): Promise<string> {
  return (await answerOn(toolset, name, args)).text
}

/** Calls one tool from a toolset the host handed out and returns its structured answer. */
export async function callOn(
  toolset: AgentToolset,
  name: ToolName,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const tool = toolset.tools.find((one) => one.name === name)
  if (tool === undefined) throw new Error(`no such tool: ${name}`)
  return (await tool.call(args)).structured as Record<string, unknown>
}

/** Calls one tool as a conversation of a host and returns its structured answer. */
export async function callAs(
  host: AgentToolHost,
  caller: string,
  name: ToolName,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  return callOn(agentToolsFor(host, caller), name, args)
}

export function lastToolset(toolsets: readonly AgentToolset[]): AgentToolset {
  const found = toolsets.at(-1)
  if (found === undefined) throw new Error('no toolset was handed to that launch')
  return found
}

export async function listedAgentIds(toolset: AgentToolset): Promise<string[]> {
  const listed = (await callOn(toolset, 'list_agents')) as { agents: { agent: string }[] }
  return listed.agents.map(({ agent }) => agent)
}

/** One answer a Claude MCP server sends over a wire the test writes by hand. */
export type Packet = {
  id?: number
  error?: { code: number }
  result?: {
    isError?: boolean
    content?: { type: string; text?: string }[]
    tools?: { name: string; description: string; inputSchema: Record<string, unknown> }[]
  }
}

/**
 * Connects a hand-written client to the Claude MCP server a toolset was configured as, over a
 * transport that keeps every answer, and returns its two requests. The server is closed with the
 * test, through `closes`.
 */
export async function rawMcpWire(
  configured: NonNullable<ReturnType<typeof claudeMcpServersFor>>,
  name: string,
  closes: (() => Promise<void>)[],
) {
  const low = (
    configured.brobot as unknown as {
      instance: { server: { connect(transport: unknown): Promise<void>; close(): Promise<void> } }
    }
  ).instance.server
  const out: Packet[] = []
  const transport: Record<string, unknown> = {
    start: async () => {},
    send: async (packet: Packet) => {
      out.push(packet)
    },
    close: async () => {},
  }
  await low.connect(transport)
  closes.push(() => low.close())
  let id = 0
  async function request(method: string, params: Record<string, unknown>) {
    const next = ++id
    ;(transport.onmessage as (packet: unknown) => void)({
      jsonrpc: '2.0',
      id: next,
      method,
      params,
    })
    await vi.waitFor(() => expect(out.some((packet) => packet.id === next)).toBe(true), {
      timeout: 5000,
    })
    return out.find((packet) => packet.id === next)!
  }
  await request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'fictional-test', version: '1' },
  })
  ;(transport.onmessage as (packet: unknown) => void)({
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  })
  return {
    call: (args: Record<string, unknown>) => request('tools/call', { name, arguments: args }),
    list: () => request('tools/list', {}),
  }
}
