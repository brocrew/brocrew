import { describe, expect, it } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { aRulesWorld } from './helpers/rules-world'
import { rulesWritesATurnLater } from './lib/rules-writes-a-turn-later'

/**
 * Card 327 W7, row 5: a person's rules write, an undo, an approval and a refusal each end the
 * rules asks they decide by the time the door answers, with their write. An asker that runs is told
 * in its own ledger at its next ordinal; one that is stopped has its stored ask settled. An ask
 * already answered is ended by nothing, as before. The second run starts each rules command a turn
 * later, as it will once the writer runs on its own worker.
 */
const world = aRulesWorld('rules-decisions')

interface LedgerRow {
  readonly ordinal: number
  readonly type: string
  readonly payload: string
}

const rowsOf = (sessionId: string, type: string): LedgerRow[] =>
  world.db
    .prepare(`SELECT ordinal, type, payload FROM events WHERE session_id = ? AND type = ?`)
    .all(sessionId, type) as LedgerRow[]

const lastOrdinalOf = (sessionId: string): number =>
  (
    world.db
      .prepare(`SELECT MAX(ordinal) AS last FROM events WHERE session_id = ?`)
      .get(sessionId) as {
      last: number | null
    }
  ).last ?? -1

const waiting = (): number => world.host.agentInstructions('fictional-worker').waiting.length

function theDecisionCases(made: (host: RuntimeHost) => RuntimeHost): void {
  /** An asker with a proposal waiting about the worker; left running, or stopped. */
  async function anAsk(
    running: boolean,
  ): Promise<{ host: RuntimeHost; asker: string; askId: string }> {
    await world.host.close(await world.opens('fictional-worker'), world.window)
    const asker = await world.opens('fictional-asker')
    const askId = world.proposes(asker, {
      about: 'fictional-worker',
      text: 'Keep the fictional ledger tidy.',
      why: 'it keeps coming up',
      expectedVersion:
        world.host.agentInstructions('fictional-worker').own.versions[0]?.version ?? 0,
    })
    if (!running) await world.host.close(asker, world.window)
    expect(waiting()).toBe(1)
    return { host: made(world.host), asker, askId }
  }

  const settledIn = (asker: string, ending: string): number[] =>
    rowsOf(asker, 'instruction_settled')
      .filter((row) => JSON.parse(row.payload).ending === ending)
      .map((row) => row.ordinal)

  it('a person’s rules write tells a running asker, at its next ordinal, when it answers', async () => {
    const { host, asker } = await anAsk(true)
    const before = lastOrdinalOf(asker)
    expect(
      await host.instructAgent(
        'fictional-worker',
        'Answer the queue first.',
        undefined,
        world.window,
      ),
    ).not.toBeNull()
    expect(waiting()).toBe(0)
    expect(settledIn(asker, 'superseded')).toEqual([before + 1])
  })

  it('a person’s rules write settles a stopped asker’s ask when it answers', async () => {
    const { host } = await anAsk(false)
    expect(
      await host.instructAgent(
        'fictional-worker',
        'Answer the queue first.',
        undefined,
        world.window,
      ),
    ).not.toBeNull()
    expect(waiting()).toBe(0)
  })

  it('an undo ends the asks about the rules it undoes when it answers', async () => {
    await world.host.close(await world.opens('fictional-worker'), world.window)
    expect(
      await world.host.instructAgent('fictional-worker', 'Rule one.', undefined, world.window),
    ).not.toBeNull()
    const { host, asker } = await anAsk(true)
    const before = lastOrdinalOf(asker)
    expect(await host.undoAgentRules('fictional-worker', 1, world.window)).not.toBeNull()
    expect(waiting()).toBe(0)
    expect(settledIn(asker, 'superseded')).toEqual([before + 1])
  })

  it('an approval writes the proposal and tells a running asker when it answers', async () => {
    const { host, asker, askId } = await anAsk(true)
    const before = lastOrdinalOf(asker)
    expect(await host.decideInstruction(askId, true, world.window)).toEqual({ outcome: 'taken' })
    expect(waiting()).toBe(0)
    expect(settledIn(asker, 'approved')).toEqual([before + 1])
    expect(world.host.agentInstructions('fictional-worker').own.versions[0]?.text).toBe(
      'Keep the fictional ledger tidy.',
    )
  })

  it('a refusal settles a stopped asker’s ask when it answers', async () => {
    const { host, askId } = await anAsk(false)
    expect(await host.decideInstruction(askId, false, world.window)).toEqual({ outcome: 'taken' })
    expect(waiting()).toBe(0)
  })

  it('an ask already answered is ended by nothing, as before', async () => {
    const { host, asker, askId } = await anAsk(true)
    expect(await host.decideInstruction(askId, false, world.window)).toEqual({ outcome: 'taken' })
    const settled = rowsOf(asker, 'instruction_settled').length
    const again = await host.decideInstruction(askId, false, world.window)
    expect(again).toEqual({
      outcome: 'refused',
      reason: 'there is no request waiting by that name, so nothing was written',
      stillOpen: false,
    })
    expect(rowsOf(asker, 'instruction_settled')).toHaveLength(settled)
  })

  it('an approval of an ask refused first writes nothing and ends nothing', async () => {
    const { host, asker, askId } = await anAsk(true)
    const versions = world.host.agentInstructions('fictional-worker').own.versions.length
    const [refused, approved] = await Promise.all([
      host.decideInstruction(askId, false, world.window),
      host.decideInstruction(askId, true, world.window),
    ])
    expect(refused).toEqual({ outcome: 'taken' })
    expect(approved).toMatchObject({ outcome: 'refused', stillOpen: false })
    expect(waiting()).toBe(0)
    expect(world.host.agentInstructions('fictional-worker').own.versions).toHaveLength(versions)
    expect(
      rowsOf(asker, 'instruction_settled').map((row) => JSON.parse(row.payload).ending),
    ).toEqual(['refused'])
  })
}

describe('a rules decision ends the asks it decides by the time it answers', () => {
  theDecisionCases((host) => host)
})

describe('…when each rules command starts a turn later', () => {
  theDecisionCases(rulesWritesATurnLater)
})
