import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { acceptedGive, aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { callAs } from './helpers/call-tool'
import { aRulesWorld } from './helpers/rules-world'
import { settleFixtureTurns } from './lib/host-fixture'

/**
 * Card 327: an awaited command met by something else before its caller hears back. A quit begun in
 * the same tick leaves the write whole and the answer true. Of two presses on one waiting request,
 * one is taken.
 */

const settle = () => settleFixtureTurns(4, 25)

describe('a quit with an awaited write in hand', () => {
  let world: AServiceWorld
  afterEach(async () => world.cleanUp())

  it('keeps a reply and its file whole when the quit begins in the same tick', async () => {
    world = aServiceWorld()
    world.anAgent('giver', 'normal')
    world.anAgent('helper', 'normal')
    const host = world.aHost()
    const giver = await world.aPersonOpens(host, 'giver')
    const given = acceptedGive(await world.gives(host, giver, 'helper'))
    const helper = given.owner
    host.claimSession(helper, world.window)
    await settle()
    const file = join(world.store.recordedOne(helper)!.cwd, 'findings.md')
    writeFileSync(file, '# Fictional findings\n')

    const replying = callAs(host, helper, 'reply_to_parent', {
      piece: given.label,
      outcome: 'done',
      summary: 'The fictional schema is migrated.',
      resources: [file],
    })
    const [replied] = await Promise.all([replying, host.closeAll()])
    await settle()

    expect(replied).toMatchObject({ outcome: 'ok' })
    expect(world.ledger(helper).filter((event) => event.type === 'work_replied')).toHaveLength(1)
    expect(world.store.resourcesOf(given.piece)).toHaveLength(1)
  })
})

describe('two presses on one waiting rules request in the same tick', () => {
  const rules = aRulesWorld('two-presses-on-one-request')

  it.each([
    { order: 'approve then refuse', presses: [true, false], versions: 1 },
    { order: 'refuse then approve', presses: [false, true], versions: 0 },
  ])('$order: the first is taken, and the rules agree with it', async ({ presses, versions }) => {
    const asker = await rules.opens('fictional-asker-one')
    await rules.opens('fictional-subject')
    const ask = rules.proposes(asker, {
      about: 'fictional-subject',
      text: 'Fictional rule A.',
      why: 'A fictional reason.',
      expectedVersion: 0,
    })

    const answers = await Promise.all(
      presses.map((approve) => rules.host.decideInstruction(ask, approve, rules.window)),
    )

    expect(answers.map((answer) => answer.outcome)).toEqual(['taken', 'refused'])
    expect(
      rules.db.prepare(`SELECT count(*) AS n FROM events WHERE type = 'instruction_settled'`).get(),
    ).toEqual({ n: 1 })
    expect(rules.host.agentInstructions('fictional-subject').own.versions).toHaveLength(versions)
  })
})
