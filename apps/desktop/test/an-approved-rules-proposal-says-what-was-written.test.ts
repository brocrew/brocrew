import { describe, expect, it } from 'vitest'
import { aRulesWorld } from './helpers/rules-world'

/**
 * A person approves an agent's proposal for another profile's standing rules. Approval writes the
 * rules, then ends the proposal. Here only the row that ends the proposal fails to save (a real
 * SQLite failure the store does not retry, raised on that one row). What the person is answered,
 * and whether the proposal still waits, must agree with whether the rules were written.
 */
describe('an approved rules proposal answers what was written', () => {
  const world = aRulesWorld('rules-ok')
  const { opens } = world

  const anAskIsWaiting = async (): Promise<{ asking: string; askId: string }> => {
    await world.host.close(await opens('fictional-worker'), world.window)
    await world.host.close(await opens('fictional-asker'), world.window)
    const asking = await opens('fictional-asker')
    const askId = world.proposes(asking, {
      about: 'fictional-worker',
      text: 'Keep the fictional ledger tidy.',
      why: 'it keeps coming up',
      expectedVersion: 0,
    })
    expect(world.host.agentInstructions('fictional-worker').waiting).toHaveLength(1)
    return { asking, askId }
  }

  const approve = async (askId: string): Promise<unknown> => {
    try {
      return await world.host.decideInstruction(askId, true, world.window)
    } catch (error) {
      return { threw: String(error) }
    }
  }

  const whatHappened = (answer: unknown) => {
    const reading = world.host.agentInstructions('fictional-worker')
    return {
      rulesWritten: (reading.own.versions[0]?.version ?? 0) > 0,
      personToldTaken: (answer as { outcome?: string }).outcome === 'taken',
      stillWaiting: reading.waiting.length,
    }
  }

  /**
   * The rules either were written, and the person is told so with nothing left waiting; or the
   * write rolled back, and the person is not told "taken", the proposal still waits, and no
   * ending reached the window.
   */
  const answersWhatWasWritten = async (askId: string): Promise<void> => {
    const before = world.window.messages.length
    const said = whatHappened(await approve(askId))
    const ending = world.window.messages
      .slice(before)
      .filter((message) => JSON.stringify(message).includes('instruction_settled'))
    if (said.rulesWritten) {
      expect(said).toEqual({ rulesWritten: true, personToldTaken: true, stillWaiting: 0 })
    } else {
      expect(said).toEqual({ rulesWritten: false, personToldTaken: false, stillWaiting: 1 })
      expect(ending).toEqual([])
    }
  }

  it('control: with every write working, approval writes the rules and says so', async () => {
    const { askId } = await anAskIsWaiting()
    expect(whatHappened(await approve(askId))).toEqual({
      rulesWritten: true,
      personToldTaken: true,
      stillWaiting: 0,
    })
  })

  it('while the asking conversation is open', async () => {
    const { askId } = await anAskIsWaiting()
    world.theEndingRowCannotBeSaved()
    await answersWhatWasWritten(askId)
  })

  it('after the asking conversation has closed', async () => {
    const { asking, askId } = await anAskIsWaiting()
    await world.host.close(asking, world.window)
    world.theEndingRowCannotBeSaved()
    await answersWhatWasWritten(askId)
  })
})
