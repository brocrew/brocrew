import { afterEach, beforeEach, expect } from 'vitest'
import { agentCallerId, agentToolsFor } from '../../src/main/runtime/agent-tools'
import { answerCodexToolCall } from '../../../../packages/runtime/src/codex/agent-tools'
import type { AgentToolAnswer } from '@brobot2/runtime'
import { archivedConversationsIn } from '../../src/main/archived-file'
import type { RuntimeHost } from './test-host'
import { aServiceWorld, type AServiceWorld } from './a-service-world'

export const ORIGINAL = 'Please check the fictional release notes.'
const HANDOVER = 'The target owns this subject.'
export const movedWords = (original = ORIGINAL) =>
  `Hand-over from the offering agent:\n\n${HANDOVER}\n\nThe person’s own words:\n\n> ${original}`

export function aMoveRequestFixture() {
  let world: AServiceWorld
  let fixture: {
    world: AServiceWorld
    host: RuntimeHost
    source: string
    target: string
    offer: (destination?: string) => Promise<string>
    targetWords: () => ReturnType<AServiceWorld['ledger']>
  }
  beforeEach(async () => {
    world = aServiceWorld()
    world.anAgent('source', 'normal')
    world.anAgent('target', 'normal')
    const host = world.aHost({ archived: archivedConversationsIn(world.db) })
    const source = await world.aPersonOpens(host, 'source')
    const target = await world.aPersonOpens(host, 'target')
    await host.send(source, ORIGINAL, world.window)
    fixture = {
      world,
      host,
      source,
      target,
      offer: (destination = target) => offerMoveRequest(host, source, destination),
      targetWords: () => world.ledger(target).filter((event) => event.type === 'user_turn'),
    }
  })
  afterEach(async () => world.cleanUp())
  return () => fixture
}

export async function offerMoveRequest(host: RuntimeHost, source: string, target: string) {
  const result = await host.raiseAQuestion(
    {
      piece: null,
      question: HANDOVER,
      options: [],
      who: 'a-person',
      agent: null,
      moveTo: target,
    },
    { ownerId: agentCallerId(source) },
  )
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(result.refusal.reason)
  return result.question
}

/** Makes the new conversation's handover row fail to write; counts the attempts, and puts it back. */
export function aHandoverRowThatFails(
  world: AServiceWorld,
  target: string,
): { readonly attempts: () => number; readonly restore: () => void } {
  const append = world.store.append
  let attempts = 0
  world.store.append = (id, ordinal, event, at) => {
    if (id === target && event.type === 'message_unqueued' && event.reason === 'handover') {
      attempts += 1
      throw new Error('fictional handover write failed')
    }
    append(id, ordinal, event, at)
  }
  return { attempts: () => attempts, restore: () => (world.store.append = append) }
}

export async function throughMoveTool(
  host: RuntimeHost,
  source: string,
  args: Record<string, unknown>,
) {
  const final = agentToolsFor(host, source)
  let seen: AgentToolAnswer | undefined
  const wrapped = {
    ...final,
    tools: final.tools.map((tool) =>
      tool.name !== 'ask_question'
        ? tool
        : {
            ...tool,
            call: async (input: Record<string, unknown>) => {
              seen = await tool.call(input)
              return seen
            },
          },
    ),
  }
  const carrier = await answerCodexToolCall(wrapped, {
    namespace: final.server,
    tool: 'ask_question',
    arguments: args,
  })
  expect(seen).toBeDefined()
  expect(carrier.success).toBe(true)
  expect(carrier.contentItems).toEqual([{ type: 'inputText', text: seen!.text }])
  return seen!
}
