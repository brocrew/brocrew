import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { expect } from 'vitest'
import {
  createTranscript,
  type applyEvent,
  type ToolItem,
  type TranscriptState,
} from '../../src/renderer/src/lib/transcript'
import {
  outgoingCard,
  type OutgoingCardReading,
  type OutgoingCardWords,
} from '../../src/renderer/src/lib/outgoing-card'
import type { AgentIdentity } from '../../src/shared/runtime-ipc'
import type { WorkEdge } from '../../src/shared/who-called-whom'

/** What the tests of the give and new-brief cards share: the cast, the rows and the reading. */

export const CLAUDE = { prefix: 'mcp__', separator: '__' }
export const CODEX = { prefix: '', separator: '__' }

/** The inventory a session is told, naming the tools it was handed. */
export const inventoryOf = (tools: readonly string[], naming = CLAUDE): TranscriptEvent =>
  ({
    type: 'tool_inventory',
    naming,
    declared: {
      server: 'brobot',
      tools: tools.map((name) => ({ name, description: '', parameters: [] })),
    },
    published: null,
  }) as unknown as TranscriptEvent

/** The conversation the piece went to: Ayo's. */
export const OWNER = 'sess_0d870a6d-1c2b-4e5f-8a9b-0c1d2e3f4a5b'

export const TITLE = 'Make the rail say what the card says'

export const result = (id: string, summary: string, ok = true): TranscriptEvent =>
  ({ type: 'tool_result', id, summary, ok }) as TranscriptEvent

/** The provider's tool row: the arguments as JSON, cut at 200 as both adapters cut them. */
export const cutCall = (id: string, args: Record<string, unknown>, name: string) => {
  const whole = JSON.stringify(args)
  return {
    type: 'tool_call' as const,
    id,
    name,
    summary: whole.length > 200 ? `${whole.slice(0, 200)}…` : whole,
  }
}

/** The cast's reading of one piece this conversation gave out. */
export const edge = (label: string, piece: string, to = OWNER): WorkEdge => ({
  piece,
  label,
  title: TITLE,
  from: 'sess_giver',
  fromIdentity: 'brobot',
  to,
  toIdentity: to === OWNER ? 'dev' : 'qa',
  state: 'working',
  givenAt: 0,
  endedAt: null,
})

export const IDS = [
  { id: 'aid:brobot', slug: 'brobot', displayName: 'BroBot' },
  { id: 'aid:dev', slug: 'dev', displayName: 'Ayo' },
] as unknown as AgentIdentity[]

/** Folds events through the given transcript door, which differs between the tests. */
export const foldingWith =
  (apply: typeof applyEvent) =>
  (events: readonly TranscriptEvent[]): TranscriptState => {
    const state = createTranscript()
    for (const event of events) apply(state, event)
    return state
  }

export const tool = (state: TranscriptState, callId: string): ToolItem => {
  const found = state.items.find(
    (item): item is ToolItem & (typeof state.items)[number] =>
      item.kind === 'tool' && item.callId === callId,
  )
  expect(found, `no tool row for ${callId}`).toBeDefined()
  return found as ToolItem
}

/** The card a call draws, after saying the call was recognised. */
export const cardFrom = (
  state: TranscriptState,
  callId: string,
  gaveOut: readonly WorkEdge[] | null,
  held: ReadonlySet<string> | null = new Set(),
): OutgoingCardReading => {
  const item = tool(state, callId)
  expect(item.outgoing, 'the call was not recognised').toBeDefined()
  return outgoingCard(item, item.outgoing as OutgoingCardWords, IDS, held, gaveOut)
}
