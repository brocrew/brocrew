import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { callAs } from './helpers/call-tool'
import { aJobMade } from './lib/scheduling-calls-fixture'
import { THE_APP_ITSELF, type RuntimeHost } from './helpers/test-host'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { AgentState } from '../src/shared/agent-state-contracts'

/**
 * What the conversation listing says of each conversation (its state) is what a state derived from
 * scratch says, after every way a state can change. The fresh derivation is the agent card, which
 * never goes through the listing, so these hold whether or not the listing keeps any state between
 * its reads. Every case lists once first (so anything the listing kept is kept), changes one thing,
 * and lists again.
 */

const FRESH_FOR = 1_500

describe('a listed state is the state derived fresh, after every way a state changes', () => {
  let world: AServiceWorld
  let host: RuntimeHost

  beforeEach(() => {
    world = aServiceWorld()
    for (const slug of ['giver', 'helper', 'second', 'asker']) world.anAgent(slug, 'normal')
    host = onTheWindowReader(world)
  })
  afterEach(async () => {
    await world.cleanUp()
  })

  const listed = async () => {
    const answer = await host.listConversations()
    if ('refused' in answer) throw new Error(answer.refused)
    return [...answer.resumable, ...answer.unresumable]
  }
  const listedState = async (id: string): Promise<AgentState | undefined> =>
    (await listed()).find((row) => row.sessionId === id)?.state
  const fresh = (id: string): AgentState | undefined =>
    host.agentCard(id, THE_APP_ITSELF, id)?.state

  /** Every listed row says what the card says, on one reading with no second chance. */
  const everyListedStateIsFresh = async (...named: string[]): Promise<void> => {
    const rows = await listed()
    for (const id of named) expect(rows.map((row) => row.sessionId)).toContain(id)
    for (const row of rows) expect(row.state, row.sessionId).toEqual(fresh(row.sessionId))
  }
  /**
   * Waits until a fresh derivation says what is wanted and what is settling has settled, then reads
   * the listing once: it must say it too, and so must every other row.
   */
  const comesToSay = async (
    id: string,
    want: AgentState | ReturnType<typeof expect.objectContaining>,
  ) => {
    await itSettles(() => expect(fresh(id)).toEqual(want))
    expect(await listedState(id)).toEqual(want)
    await everyListedStateIsFresh(id)
  }
  const itSettles = async (condition: () => void): Promise<void> => {
    await vi.waitFor(condition, { timeout: FRESH_FOR })
    await new Promise((resolve) => setTimeout(resolve, 60))
  }
  const opens = async (profile: string, approvalMode: 'auto' | 'ask' = 'auto'): Promise<string> => {
    const { sessionId } = await host.createSession(
      { provider: 'claude', profileId: profile, cwd: world.folder, approvalMode },
      world.window,
    )
    return sessionId
  }
  const tool = (as: string, name: Parameters<typeof callAs>[2], args: Record<string, unknown>) =>
    callAs(host, as, name, args)

  /** A piece given to a new conversation of a profile: the holder and the piece. */
  const gives = async (giver: string, profile: string) => {
    const given = await world.gives(host, giver, profile)
    if (!given.ok) throw new Error(JSON.stringify(given))
    return { helper: given.found, piece: given.piece }
  }
  /** The profile's provider, as the double that stands in for it. */
  const providerOf = (profile: string): FakeSessionHandle =>
    world.handleOf(profile) as FakeSessionHandle
  const waitingOn = (state: AgentState | undefined): readonly string[] =>
    state?.is === 'waiting-on-a-worker' ? state.on : []

  /** The giver has opened and given a piece to the helper; both have been listed once. */
  const aGiverWithAHelper = async (approvalMode: 'auto' | 'ask' = 'auto') => {
    const giver = await opens('giver', approvalMode)
    const { helper, piece } = await gives(giver, 'helper')
    await everyListedStateIsFresh(giver, helper)
    return { giver, helper, piece }
  }

  it('a turn that begins and ends moves a conversation to active and back to idle', async () => {
    const id = await opens('second')
    await comesToSay(id, { is: 'idle' })
    const handle = providerOf('second')
    handle.holdNextTurn()
    await handle.send('begin')
    await comesToSay(id, { is: 'active' })
    await handle.interrupt()
    await comesToSay(id, { is: 'idle' })
  })

  it('a card a helper parks on, once the person answers it, moves the helper out of needs-you', async () => {
    const { helper } = await aGiverWithAHelper('ask')
    await comesToSay(helper, { is: 'needs-you' })
    const card = world.ledger(helper).find((event) => event.type === 'permission_request') as
      { id: string } | undefined
    expect(card).toBeDefined()
    await host.respondPermission(helper, card!.id, { outcome: 'allow' }, world.window)
    await itSettles(() => expect(fresh(helper)).not.toEqual({ is: 'needs-you' }))
    await everyListedStateIsFresh(helper)
  })

  it('work given moves the giver to waiting on the holder, and the holder’s reply moves it back', async () => {
    const { giver, helper } = await aGiverWithAHelper()
    await comesToSay(giver, expect.objectContaining({ is: 'waiting-on-a-worker' }))
    const replied = await tool(helper, 'reply_to_parent', {
      piece: 'W1.1',
      outcome: 'done',
      summary: 'the room is booked',
    })
    expect(replied, JSON.stringify(replied)).toMatchObject({ outcome: 'ok' })
    await comesToSay(giver, { is: 'idle' })
  })

  it('a second piece given to another holder moves the giver to waiting on two, and taking one back moves it to one', async () => {
    const { giver } = await aGiverWithAHelper()
    const next = await gives(giver, 'second')
    await comesToSay(
      giver,
      expect.objectContaining({ is: 'waiting-on-a-worker', on: expect.any(Array) }),
    )
    expect(waitingOn(await listedState(giver))).toHaveLength(2)
    const took = await tool(giver, 'withdraw_task', { piece: next.piece })
    expect(took, JSON.stringify(took)).toMatchObject({ outcome: 'ok' })
    await itSettles(() => expect(waitingOn(fresh(giver))).toHaveLength(1))
    expect(waitingOn(await listedState(giver))).toHaveLength(1)
    await everyListedStateIsFresh(giver)
  })

  it('a question a child puts to its parent moves both, and the parent’s answer moves both back', async () => {
    const { giver, helper } = await aGiverWithAHelper()
    const asked = await tool(helper, 'ask_question', {
      who_answers: 'the-parent',
      question: 'which room?',
    })
    expect(asked, JSON.stringify(asked)).toMatchObject({ outcome: 'ok' })
    await comesToSay(helper, expect.objectContaining({ is: 'waiting-on-an-answer' }))
    await comesToSay(giver, expect.objectContaining({ is: 'owes-an-answer' }))
    const answered = await tool(giver, 'answer_question', {
      question: asked.question as string,
      asked_by: helper,
      answers: [{ part: 'answer', answer: ['the big one'] }],
    })
    expect(answered, JSON.stringify(answered)).toMatchObject({ outcome: 'ok' })
    await comesToSay(giver, expect.objectContaining({ is: 'waiting-on-a-worker' }))
    await everyListedStateIsFresh(helper)
  })

  it('a holder renamed by a person renames it in the state of the conversation waiting on it', async () => {
    const { giver } = await aGiverWithAHelper()
    await comesToSay(giver, expect.objectContaining({ is: 'waiting-on-a-worker' }))
    const before = JSON.stringify(await listedState(giver))
    await host.setAgentDisplayName('helper', 'Hannah the helper')
    await itSettles(() => expect(JSON.stringify(fresh(giver))).toContain('Hannah'))
    expect(JSON.stringify(await listedState(giver))).toContain('Hannah')
    expect(JSON.stringify(await listedState(giver))).not.toBe(before)
    await everyListedStateIsFresh(giver)
  })

  it('a conversation a person closes, and a host started again, list what a fresh read says', async () => {
    const { giver, helper } = await aGiverWithAHelper()
    await host.close(helper, world.window)
    await itSettles(() => expect(fresh(helper)).toBeDefined())
    await everyListedStateIsFresh(giver, helper)
    await host.closeAll()
    host = onTheWindowReader(world)
    await everyListedStateIsFresh(giver, helper)
  })

  it('a reply to work given by a conversation that is no longer running moves the state it lists', async () => {
    const { giver, helper } = await aGiverWithAHelper()
    await host.close(giver, world.window)
    await itSettles(() => expect(fresh(giver)).toBeDefined())
    await everyListedStateIsFresh(giver, helper)
    const before = await listedState(giver)
    const replied = await tool(helper, 'reply_to_parent', {
      piece: 'W1.1',
      outcome: 'done',
      summary: 'booked',
    })
    expect(replied, JSON.stringify(replied)).toMatchObject({ outcome: 'ok' })
    await itSettles(() => expect(fresh(giver)).not.toEqual(before))
    expect(await listedState(giver)).toEqual(fresh(giver))
    await everyListedStateIsFresh(giver, helper)
  })

  it('a reply written through another connection to the database moves the giver’s listed state', async () => {
    const { giver, helper, piece } = await aGiverWithAHelper()
    await comesToSay(giver, expect.objectContaining({ is: 'waiting-on-a-worker' }))
    const connection = openDatabase(join(world.folder, 'brobot2.sqlite'))
    try {
      const elsewhere = createSessionStore(connection, () => world.clock++)
      elsewhere.append(
        helper,
        elsewhere.nextOrdinal(helper),
        { type: 'work_replied', piece, outcome: 'done', summary: 'booked', resources: [] },
        world.clock++,
      )
      await comesToSay(giver, { is: 'idle' })
    } finally {
      connection.close()
    }
  })

  it('a scheduled wake-up that passes its time says no time any more, though nothing else moved', async () => {
    const id = await opens('second')
    const daily = { id: 'job_daily', schedule: '0 3 * * *', recurring: true, prompt: 'check it' }
    const handle = providerOf('second')
    handle.simulateScheduledWork(aJobMade(daily, 'toolu_daily', world.clock))
    handle.simulateScheduledWork({ jobs: [daily] })
    await comesToSay(id, { is: 'scheduled', dueAt: expect.any(Number) })
    // Its time passes. Nothing is written in its own ledger; another conversation's commit moves the
    // listing, which must say what the clock says of this one now.
    const other = await opens('asker')
    world.clock += 13 * 3_600_000
    providerOf('asker').simulateBackgroundWork({
      running: [{ id: 'job', toolCallId: 'call', kind: 'local_bash' }],
    })
    await comesToSay(other, expect.objectContaining({ is: 'in-the-background' }))
    await comesToSay(id, { is: 'scheduled', dueAt: null })
  })
})

/** A host listing through the window reader, as the app does. */
function onTheWindowReader(world: AServiceWorld): RuntimeHost {
  const engine = new WindowReadEngine(join(world.folder, 'brobot2.sqlite'))
  return world.aHost({
    windowReader: { read: async (query) => engine.read(query), close: async () => engine.close() },
    windowWriterStamp: windowWriterSampler(world.db, () => true),
    limitsWriterStamp: limitsWriterSampler(world.db, () => true),
    // As in the app, a window takes pushed states: change tracking only runs where it has one.
    statesMoved: () => undefined,
  })
}
