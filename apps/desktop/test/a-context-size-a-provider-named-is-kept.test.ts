import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ContextReading } from '@brobot2/runtime'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { F093World, waitFor, type Handed } from './lib/f093-host'

/**
 * A provider may name a model's context size only when a turn ends. The host keeps it: the model's
 * later readings carry it, in any conversation on the connection and after a restart.
 */

const MODEL = 'claude-opus-9-9'

const counted = (used: number, model = MODEL) => ({ kind: 'tokens' as const, used, model })

const sized = (used: number) => ({
  kind: 'proportional' as const,
  used,
  window: 1_000_000,
  windowSource: 'reported' as const,
  model: MODEL,
})

describe('a context size a provider named is kept', () => {
  let world: F093World
  let host: RuntimeHost

  beforeEach(() => {
    world = new F093World()
    host = world.buildHost()
  })

  afterEach(async () => {
    await world.dispose()
  })

  const aClaudeConversation = async (): Promise<{ id: string; handed: Handed }> => {
    const id = await world.open(host, 'claude', 'ada')
    return { id, handed: world.end.newest() }
  }

  /** The reading as the ledger kept it. */
  const read = async (id: string, handed: Handed, reading: ContextReading) => {
    const before = world.countOf(id, 'context_reading')
    handed.handle.simulateContextReading(reading as never, 'message_start')
    await waitFor(() => world.countOf(id, 'context_reading') > before, 'the reading')
    const newest = world.store.newestOfType?.(id, 'context_reading')?.event
    return newest?.type === 'context_reading' ? newest.reading : null
  }

  it('the model’s later readings take the size, here and in another conversation', async () => {
    const first = await aClaudeConversation()
    expect(await read(first.id, first.handed, counted(1_000))).toEqual(counted(1_000))
    expect(await read(first.id, first.handed, sized(1_010))).toEqual(sized(1_010))
    expect(await read(first.id, first.handed, counted(2_000))).toEqual(sized(2_000))

    const second = await aClaudeConversation()
    expect(await read(second.id, second.handed, counted(30))).toEqual(sized(30))
    // Another model has no size yet, and none is made up for it.
    expect(await read(second.id, second.handed, counted(40, 'zeta-model-1'))).toEqual(
      counted(40, 'zeta-model-1'),
    )
  })

  it('after a restart, the conversation’s own record says it', async () => {
    const { id, handed } = await aClaudeConversation()
    await read(id, handed, sized(1_010))
    await host.closeAll()
    host = world.buildHost()
    await host.resumeSession(id, world.window)

    expect(await read(id, world.end.newest(), counted(2_000))).toEqual(sized(2_000))
    const share = (await host.whatThisAgentWasGiven(id)).size.contextWindow
    expect(share?.tokens).toBe(1_000_000)
  })
})
