import { expect, vi } from 'vitest'
import { z } from 'zod'
import type { AgentToolset, RuntimeEvent } from '../../src/index'
import type { SessionHandle } from '../../src/runtime'
import type { Frame } from './scripted-opencode-acp'

export const toolset: AgentToolset = {
  server: 'brobot',
  instructions: 'How to use these tools.',
  tools: [
    {
      name: 'list_tasks',
      description: 'List tasks.',
      input: { state: z.string().optional() },
      call: async () => ({ text: 'none' }),
    },
    {
      name: 'interrupt_agent',
      description: 'Stop another agent.',
      input: {},
      call: async () => ({ text: 'stopped' }),
    },
  ],
}

/** A request to run a tool, as OpenCode asks it. */
export const permission = (name: string, more: Frame = {}) => ({
  toolCall: { toolCallId: 't1', name, kind: 'other', rawInput: more },
  options: [{ optionId: 'once' }, { optionId: 'always' }, { optionId: 'reject' }],
})

/** What a session says, as it arrives. */
export function heardFrom(handle: SessionHandle) {
  const events: RuntimeEvent[] = []
  void (async () => {
    for await (const event of handle.events()) events.push(event)
  })()
  const seen = <T extends RuntimeEvent['type']>(type: T) =>
    events.filter((event): event is Extract<RuntimeEvent, { type: T }> => event.type === type)
  const arrived = async <T extends RuntimeEvent['type']>(type: T) => {
    await vi.waitFor(() => expect(seen(type).length).toBeGreaterThan(0))
    return seen(type).at(-1)!
  }
  return { events, seen, arrived }
}
