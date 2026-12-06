import type { TranscriptEvent } from '../../src/shared/conversation-events'

/** A message between two agents, as each end draws it: the sender's page and the recipient's. */
export const PAYLOAD = {
  outcome: 'ok',
  agent: { name: 'BroBot', state: 'idle', pieces: [{ label: 'W1', title: 'Test it' }] },
}
export const PROSE = 'BroBot (brobot) · idle · holds W1 · Test it'
export const NOTE = `${PROSE}${JSON.stringify(PAYLOAD)}`

export const inventory = (tools: readonly string[]): TranscriptEvent =>
  ({
    type: 'tool_inventory',
    naming: { prefix: 'mcp__', separator: '__' },
    declared: {
      server: 'brobot',
      tools: tools.map((name) => ({ name, description: '', parameters: [] })),
    },
    published: null,
  }) as unknown as TranscriptEvent

/** ⚑ Ada's own page: the call, the host's row carrying the words, and its receipt. */
export const sent = (text: string): TranscriptEvent[] => [
  inventory(['message_agent']),
  {
    type: 'tool_call',
    id: 'c1',
    name: 'mcp__brobot__message_agent',
    summary: JSON.stringify({ agent: 'sess_brobot', kind: 'note' }),
  } as TranscriptEvent,
  {
    type: 'message_sent',
    to: 'sess_brobot',
    toProfile: 'brobot',
    kind: 'note',
    delivery: 'sent',
    onBehalfOfAPerson: false,
    text,
  } as TranscriptEvent,
  { type: 'tool_result', id: 'c1', summary: 'sent', ok: true } as TranscriptEvent,
]

/** ⚑ BroBot's page: the same words, arrived as a turn relayed from Ada. */
export const arrived = (text: string): TranscriptEvent[] => [
  {
    type: 'user_turn',
    text,
    relayedFrom: 'sess_ada',
    relayedFromProfile: 'ada',
  } as TranscriptEvent,
]
