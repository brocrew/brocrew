import { describe, expect, it } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { aRulesWorld } from './helpers/rules-world'

/**
 * Two doors write a profile's standing rules and then end any proposal still waiting for it: the
 * creating profile's own write (write_agent_rules) and the person's save in the rules editor. Here
 * only the row that ends the waiting proposal fails to save (a real SQLite failure the store does
 * not retry, raised on that one row). Whoever wrote must be told what was actually saved.
 */
describe('a rules write that ends a waiting proposal answers what was written', () => {
  const world = aRulesWorld('rules-write')
  const { opens } = world

  /**
   * `fictional-maker` creates `fictional-worker`, so it may write the worker's rules itself.
   * `fictional-asker` has a proposal for the worker waiting when a rules write lands.
   */
  const aCreatorAndAWaitingAsk = async (): Promise<{ maker: string }> => {
    await world.host.close(await opens('fictional-maker'), world.window)
    const maker = await opens('fictional-maker')
    const made = await world.host.createAgentFor(
      maker,
      { slug: 'fictional-worker', displayName: null, provider: null },
      { ownerId: agentCallerId(maker) },
      null,
      null,
    )
    if (!made.ok) throw new Error('the worker was not created')
    await world.host.close(await opens('fictional-asker'), world.window)
    const asking = await opens('fictional-asker')
    world.proposes(asking, {
      about: 'fictional-worker',
      text: 'Keep the fictional ledger tidy.',
      why: 'it keeps coming up',
      expectedVersion: 0,
    })
    await world.host.close(asking, world.window)
    expect(world.host.agentInstructions('fictional-worker').waiting).toHaveLength(1)
    return { maker }
  }

  const rulesVersion = (): number =>
    world.host.agentInstructions('fictional-worker').own.versions[0]?.version ?? 0

  const creatorWrites = async (maker: string): Promise<boolean> => {
    try {
      const outcome = await world.host.writeAgentRules(
        maker,
        {
          about: 'fictional-worker',
          text: 'Answer the fictional queue first.',
          why: 'its creator decided',
          expectedVersion: 0,
        },
        { ownerId: agentCallerId(maker) },
      )
      return outcome.ok
    } catch {
      return false
    }
  }

  const personSaves = async (): Promise<boolean> => {
    try {
      return (
        (await world.host.instructAgent(
          'fictional-worker',
          'Answer the fictional queue first.',
          undefined,
          world.window,
        )) !== null
      )
    } catch {
      return false
    }
  }

  it('control: the creator’s write saves, says so, and ends the waiting proposal', async () => {
    const { maker } = await aCreatorAndAWaitingAsk()
    expect(await creatorWrites(maker)).toBe(true)
    expect(rulesVersion()).toBe(1)
    expect(world.host.agentInstructions('fictional-worker').waiting).toHaveLength(0)
  })

  it('control: the person’s save saves, says so, and ends the waiting proposal', async () => {
    await aCreatorAndAWaitingAsk()
    expect(await personSaves()).toBe(true)
    expect(rulesVersion()).toBe(1)
    expect(world.host.agentInstructions('fictional-worker').waiting).toHaveLength(0)
  })

  it('the creator is told its write succeeded whenever the rules were written', async () => {
    const { maker } = await aCreatorAndAWaitingAsk()
    world.theEndingRowCannotBeSaved()
    const told = await creatorWrites(maker)
    expect({ written: rulesVersion() === 1, told }).toEqual({
      written: rulesVersion() === 1,
      told: rulesVersion() === 1,
    })
  })

  it('the person is told the save succeeded whenever the rules were written', async () => {
    await aCreatorAndAWaitingAsk()
    world.theEndingRowCannotBeSaved()
    const told = await personSaves()
    expect({ written: rulesVersion() === 1, told }).toEqual({
      written: rulesVersion() === 1,
      told: rulesVersion() === 1,
    })
  })

  it('the person is told the undo succeeded whenever it was written', async () => {
    await aCreatorAndAWaitingAsk()
    expect(await personSaves()).toBe(true)
    const asking = await opens('fictional-asker')
    world.proposes(asking, {
      about: 'fictional-worker',
      text: 'Keep the fictional ledger tidy.',
      why: 'it keeps coming up',
      expectedVersion: 1,
    })
    await world.host.close(asking, world.window)
    world.theEndingRowCannotBeSaved()
    let told: boolean
    try {
      told = (await world.host.undoAgentRules('fictional-worker', 1, world.window)) !== null
    } catch {
      told = false
    }
    expect({ undone: rulesVersion() === 2, told }).toEqual({
      undone: rulesVersion() === 2,
      told: rulesVersion() === 2,
    })
  })
})
