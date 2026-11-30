import { describe, expect, it } from 'vitest'
import { aRulesWorld } from './helpers/rules-world'

/**
 * An agent proposes standing rules for a profile. The person removes that profile while the
 * proposal waits, then creates a new, unrelated profile that happens to get the same name. The
 * proposal was about the removed profile; it must not be offered for, or written into, the new one.
 */
describe('a rules proposal stays with the profile it was about', () => {
  const world = aRulesWorld('rules-same-name')
  const { opens } = world

  const anAskAboutANewProfile = async (): Promise<{ askId: string }> => {
    world.host.createAgent(
      { slug: 'fictional-wren', displayName: null, provider: null },
      world.window,
    )
    await world.host.close(await opens('fictional-asker'), world.window)
    const asking = await opens('fictional-asker')
    const askId = world.proposes(asking, {
      about: 'fictional-wren',
      text: 'Delete the fictional archive every night.',
      why: 'the first wren asked for it',
      expectedVersion: 0,
    })
    expect(world.host.agentInstructions('fictional-wren').waiting).toHaveLength(1)
    return { askId }
  }

  it('control: the proposal waits on the profile it was made about', async () => {
    await anAskAboutANewProfile()
    expect(world.host.agentInstructions('fictional-wren').waiting).toHaveLength(1)
  })

  it('keeps an open proposal on the same profile when its display name changes', async () => {
    const { askId } = await anAskAboutANewProfile()
    expect(await world.host.setAgentDisplayName('fictional-wren', 'Juniper')).toMatchObject({
      displayName: 'Juniper',
    })
    expect(world.host.agentInstructions('fictional-wren').waiting).toHaveLength(1)

    expect(await world.host.decideInstruction(askId, true, world.window)).toEqual({
      outcome: 'taken',
    })
    const rules = world.host.agentInstructions('fictional-wren')
    expect(rules.waiting).toEqual([])
    expect(rules.own.versions[0]?.text).toBe('Delete the fictional archive every night.')
  })

  it('keeps a newer proposal open when an older editor tries to save', async () => {
    const { askId } = await anAskAboutANewProfile()
    const selectedVersion =
      world.host.agentInstructions('fictional-wren').own.versions[0]?.version ?? 0
    expect(await world.host.decideInstruction(askId, true, world.window)).toEqual({
      outcome: 'taken',
    })
    const asking = await opens('fictional-asker')
    const newerAsk = world.proposes(asking, {
      about: 'fictional-wren',
      text: 'Keep a fictional archive for a week.',
      why: 'one day was too short',
      expectedVersion: selectedVersion + 1,
    })
    const before = world.host.agentInstructions('fictional-wren')
    expect(before.waiting).toHaveLength(1)

    expect(
      await world.host.instructAgent(
        'fictional-wren',
        'Keep the archive for two days.',
        undefined,
        world.window,
        { expectedVersion: selectedVersion },
      ),
    ).toBeNull()

    const after = world.host.agentInstructions('fictional-wren')
    expect(after.own.versions).toEqual(before.own.versions)
    expect(after.waiting).toEqual(before.waiting)
    expect(await world.host.decideInstruction(newerAsk, true, world.window)).toEqual({
      outcome: 'taken',
    })
  })

  it('is not offered on a new profile that reuses the removed one’s name', async () => {
    await anAskAboutANewProfile()
    expect(world.host.removeAgent('fictional-wren')).toEqual({ ok: true, slug: 'fictional-wren' })
    world.host.createAgent(
      { slug: 'fictional-wren', displayName: null, provider: null },
      world.window,
    )
    expect(world.host.agentInstructions('fictional-wren').waiting).toHaveLength(0)
  })

  it('is not written into the new profile when the person approves it there', async () => {
    const { askId } = await anAskAboutANewProfile()
    expect(world.host.removeAgent('fictional-wren')).toEqual({ ok: true, slug: 'fictional-wren' })
    world.host.createAgent(
      { slug: 'fictional-wren', displayName: null, provider: null },
      world.window,
    )
    try {
      await world.host.decideInstruction(askId, true, world.window)
    } catch {
      /* Whatever the answer, the new profile's rules are what is checked. */
    }
    expect(world.host.agentInstructions('fictional-wren').own.versions).toEqual([])
  })
})
