import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeEventMessage } from '../src/shared/runtime-ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { archivedConversationsIn } from '../src/main/archived-file'
import type { MovedRequests } from '../src/main/database/moved-requests'
import type { WorkReplies } from '../src/main/database/work-replies'
import { acceptedGive, aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { ORIGINAL, offerMoveRequest } from './helpers/move-request-world'
import { callAs } from './helpers/call-tool'
import { recordForwardedQuestion } from './lib/forwarded-question-fixture'
import { RecordingSink } from './lib/host-fixture'

/**
 * A person's Move and an agent's reply each write several rows as one record. By the time the press
 * or the tool call answers, every row is on the record and every window has been shown it at the
 * ordinal it was recorded at, and the conversations go on writing at later ordinals. Each case runs
 * with the commands writing at once, and with them writing a turn later, as a worker will.
 */

const aTurnLater = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

const MODES = [
  { name: 'written at once', later: false },
  { name: 'written a turn later', later: true },
] as const

/** What a test reaches into the host for: its two commands and its running conversations. */
type TheHostInside = {
  movedRequests: MovedRequests
  workReplies: WorkReplies
  slots: Map<string, { session: { ordinal: number } | null }>
}
const inside = (host: RuntimeHost) => host as unknown as TheHostInside

const shownSince = (window: { messages: readonly RuntimeEventMessage[] }, from: number) =>
  window.messages.slice(from)

describe.each(MODES)('a Move is recorded and shown before the press answers ($name)', (mode) => {
  let world: AServiceWorld
  afterEach(async () => world.cleanUp())

  const aMove = async () => {
    world = aServiceWorld()
    world.anAgent('source', 'normal')
    world.anAgent('target', 'normal')
    const host = world.aHost({ archived: archivedConversationsIn(world.db) })
    if (mode.later) {
      const real = inside(host).movedRequests
      inside(host).movedRequests = {
        recordMovedRequest: async (move) => aTurnLater().then(() => real.recordMovedRequest(move)),
      }
    }
    const source = await world.aPersonOpens(host, 'source')
    const target = await world.aPersonOpens(host, 'target')
    await host.send(source, ORIGINAL, world.window)
    return { host, source, target }
  }

  it('to a running conversation: both records hold their rows, and both were shown at them', async () => {
    const { host, source, target } = await aMove()
    const requestId = await offerMoveRequest(host, source, target)
    const before = world.window.messages.length

    const ack = await host.decideMoveRequest(
      { sessionId: source, requestId, decision: 'move' },
      world.window,
    )
    expect(ack.outcome).toBe('moved')

    const messageId = `move-${source}-${requestId}`
    const queued = world.store
      .events(target)
      .find(({ event }) => event.type === 'message_queued' && event.messageId === messageId)
    const decided = world.store
      .events(source)
      .find(
        ({ event }) =>
          event.type === 'user_decision' && event.requestId === requestId && event.movedTo,
      )
    expect(queued).toBeDefined()
    expect(decided).toBeDefined()
    const shown = shownSince(world.window, before)
    expect(shown).toContainEqual(
      expect.objectContaining({ sessionId: target, ordinal: queued!.ordinal }),
    )
    expect(shown).toContainEqual(
      expect.objectContaining({ sessionId: source, ordinal: decided!.ordinal }),
    )

    // The destination takes the moved words in and goes on writing past the moved row.
    await expect
      .poll(() => world.ledger(target).some((one) => one.type === 'user_turn' && one.movedFrom))
      .toBe(true)
    const after = world.store.events(target).filter((one) => one.ordinal > queued!.ordinal)
    expect(after.length).toBeGreaterThan(0)
    expect(world.ledger(target).some((one) => one.type === 'error')).toBe(false)
  })

  it('the running destination takes no ordinal the moved row holds while the command resolves', async () => {
    const { host, source, target } = await aMove()
    const requestId = await offerMoveRequest(host, source, target)
    // Between the rows' commit and the command's answer, the destination takes its next ordinal
    // from its own counter, as a compaction's note or a write failure does.
    let tookInTheGap: number | null = null
    const record = inside(host).movedRequests
    inside(host).movedRequests = {
      recordMovedRequest: async (move) => {
        const recorded = await record.recordMovedRequest(move)
        tookInTheGap = inside(host).slots.get(target)!.session!.ordinal++
        return recorded
      },
    }
    const ack = await host.decideMoveRequest(
      { sessionId: source, requestId, decision: 'move' },
      world.window,
    )
    expect(ack.outcome).toBe('moved')
    const queued = world.store
      .events(target)
      .find(({ event }) => event.type === 'message_queued' && event.movedFrom)!
    expect(tookInTheGap).toBeGreaterThan(queued.ordinal)
  })

  it('to a stopped conversation: the row waits on its record for the next start', async () => {
    const { host, source, target } = await aMove()
    const requestId = await offerMoveRequest(host, source, target)
    await host.close(target, world.window)
    await expect.poll(() => host.sessionIds.includes(target)).toBe(false)

    const ack = await host.decideMoveRequest(
      { sessionId: source, requestId, decision: 'move' },
      world.window,
    )
    expect(ack.outcome).toBe('moved')
    const waiting = world.store.messagesWaitingIn(target)
    expect(waiting.map((one) => one.messageId)).toContain(`move-${source}-${requestId}`)
    expect(world.store.theDecisionOn(source, requestId)?.movedTo?.sessionId).toBe(target)
  })
})

describe.each(MODES)('a reply is recorded and shown before the tool answers ($name)', (mode) => {
  let world: AServiceWorld
  let host: RuntimeHost
  let giver: string
  afterEach(async () => world.cleanUp())

  const aGiverAndHelper = async () => {
    world = aServiceWorld()
    world.anAgent('giver', 'normal')
    world.anAgent('helper', 'normal')
    host = world.aHost()
    if (mode.later) {
      const real = inside(host).workReplies
      inside(host).workReplies = {
        recordWorkReply: async (reply) => aTurnLater().then(() => real.recordWorkReply(reply)),
      }
    }
    giver = await world.aPersonOpens(host, 'giver')
  }

  it('with a made file and a summary too long to send whole', async () => {
    await aGiverAndHelper()
    const given = acceptedGive(await world.gives(host, giver, 'helper'))
    const helper = given.owner
    host.claimSession(helper, world.window)
    const folder = world.store.recordedOne(helper)!.cwd
    const file = join(folder, 'findings.md')
    writeFileSync(file, '# Fictional findings\n')
    const summary = `The fictional schema is migrated. ${'x'.repeat(2100)}`
    const before = world.window.messages.length

    const replied = await callAs(host, helper, 'reply_to_parent', {
      piece: given.label,
      outcome: 'done',
      summary,
      resources: [file],
    })
    expect(replied.outcome, JSON.stringify(replied)).toBe('ok')

    const row = world.store
      .events(helper)
      .find(({ event }) => event.type === 'work_replied' && event.piece === given.piece)
    expect(row).toBeDefined()
    if (row?.event.type !== 'work_replied') throw new Error('the reply was not recorded')
    const kept = world.store.resourcesOf(given.piece).map((one) => one.resource)
    // The made file and the overflow are kept, and the reply names the ids they were kept under.
    expect(row.event.resources).toHaveLength(2)
    for (const id of row.event.resources) expect(kept).toContain(id)
    expect(row.event.summary).toContain(row.event.resources[1]!)
    expect(row.event.resultDocument).toBe(row.event.resources[0])
    expect(replied.resources).toEqual(row.event.resources)
    // The window was shown the reply at the ordinal it was recorded at.
    expect(shownSince(world.window, before)).toContainEqual(
      expect.objectContaining({ sessionId: helper, ordinal: row.ordinal }),
    )
    // The replier's own next row takes a later ordinal.
    await callAs(host, helper, 'update_work', { piece: given.label, title: 'renamed after' })
    const later = world.store
      .events(helper)
      .find(({ event }) => event.type === 'work_retitled' && event.piece === given.piece)
    expect(later?.ordinal).toBeGreaterThan(row.ordinal)
  })

  it('a reply its window could not be shown still answers as recorded', async () => {
    await aGiverAndHelper()
    const given = acceptedGive(await world.gives(host, giver, 'helper'))
    const helper = given.owner
    // The window holding the helper fails to draw the reply's row as the write commits.
    class AWindowThatFails extends RecordingSink {
      override send(message: RuntimeEventMessage): void {
        if (message.event.type === 'work_replied') throw new Error('the fictional window broke')
        super.send(message)
      }
    }
    host.claimSession(helper, new AWindowThatFails('webContents:2'))
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const replied = await callAs(host, helper, 'reply_to_parent', {
      piece: given.label,
      outcome: 'done',
      summary: 'The fictional schema is migrated.',
    })
    expect(replied.outcome, JSON.stringify(replied)).toBe('ok')
    expect(
      world.store
        .events(helper)
        .some(({ event }) => event.type === 'work_replied' && event.piece === given.piece),
    ).toBe(true)
    expect(warned.mock.calls.flat().join(' ')).not.toContain('runtime write failed')
    warned.mockRestore()
  })

  it('a running passer takes no ordinal its copy ending holds while the command resolves', async () => {
    await aGiverAndHelper()
    const given = acceptedGive(await world.gives(host, giver, 'helper'))
    const helper = given.owner
    const asked = await callAs(host, helper, 'ask_question', {
      piece: given.label,
      question: 'Which fictional floor?',
      who_answers: 'the-parent',
    })
    const copy = recordForwardedQuestion(world.store, () => world.clock++, {
      asker: helper,
      original: String(asked['question']),
      forwarder: giver,
      to: 'a-person',
    })
    // Between the rows' commit and the command's answer, the passer takes its next ordinal from
    // its own counter.
    let tookInTheGap: number | null = null
    const record = inside(host).workReplies
    inside(host).workReplies = {
      recordWorkReply: async (reply) => {
        const ordinals = await record.recordWorkReply(reply)
        tookInTheGap = inside(host).slots.get(giver)!.session!.ordinal++
        return ordinals
      },
    }
    const replied = await callAs(host, helper, 'reply_to_parent', {
      piece: given.label,
      outcome: 'done',
      summary: 'The third fictional floor.',
    })
    expect(replied.outcome, JSON.stringify(replied)).toBe('ok')
    const ending = world.store
      .events(giver)
      .find(
        ({ event }) => event.type === 'question_ended_with_its_piece' && event.requestId === copy,
      )
    expect(ending).toBeDefined()
    expect(tookInTheGap).toBeGreaterThan(ending!.ordinal)
  })
})
