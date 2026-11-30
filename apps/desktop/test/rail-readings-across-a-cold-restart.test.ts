import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, it, vi } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { RuntimeBridge } from '../src/shared/runtime-ipc'
import { aServiceWorld } from './helpers/a-service-world'
import { callAs } from './helpers/call-tool'
import { deferred } from './helpers/quit-open-list-cases'
import { RecordingSink, settleFixtureTurns, waitFor } from './lib/host-fixture'

it('delivers an open conversation’s held brief once after a cold restart', async () => {
  const world = aServiceWorld()
  const compaction = deferred()
  try {
    world.anAgent('author', 'normal')
    world.anAgent('reviewer', 'normal')
    const first = world.aHost()
    const author = await world.aPersonOpens(first, 'author')
    const reviewer = await world.aPersonOpens(first, 'reviewer')
    const secondWindow = new RecordingSink('webContents:2')
    const authorTitle = 'Fictional editorial notes'
    const reviewerTitle = 'Fictional review notes'

    for (const [conversation, title] of [
      [author, authorTitle],
      [reviewer, reviewerTitle],
    ] as const) {
      expect(
        await executeRuntimeCommand(first, world.window, {
          kind: 'renameConversation',
          conversation,
          title,
        }),
      ).toMatchObject({ ok: true, title })
    }

    await callAs(first, author, 'ask_question', {
      who_answers: 'a-person',
      question: 'Which fictional edition should we use?',
    })
    const handle = world.handleOf('reviewer')
    if (!(handle instanceof FakeSessionHandle)) throw new Error('expected the fake provider')
    handle.holdNextTurn()
    await first.send(reviewer, 'Read the draft', world.window)
    await waitFor(
      () =>
        first
          .resumableSessions()
          .some((row) => row.sessionId === reviewer && row.state.is === 'active'),
      'the reviewer in its accepted turn',
    )
    const held = await world.gives(first, author, 'reviewer', { to: reviewer })
    expect(held).toMatchObject({ ok: true, delivery: 'held' })
    if (!held.ok) throw new Error('the brief was refused')
    const queuedBrief = world
      .ledger(reviewer)
      .find((row) => row.type === 'message_queued' && row.piece === held.piece)
    if (queuedBrief?.type !== 'message_queued') throw new Error('the held brief was not queued')

    const counts = async (host: RuntimeHost, sink: RecordingSink) => {
      const rows = (await executeRuntimeCommand(host, sink, { kind: 'listResumable' })) as Awaited<
        ReturnType<RuntimeBridge['listResumable']>
      >
      const workspace = (await executeRuntimeCommand(host, sink, {
        kind: 'readWorkspace',
      })) as Awaited<ReturnType<RuntimeBridge['readWorkspace']>>
      const waiting = workspace.needsYou
      if (waiting.counted !== 'in-full') throw new Error('the waiting count was incomplete')
      return {
        waiting: waiting.count,
        working: rows.filter(
          ({ running, state }) =>
            running !== 'not-running' &&
            (state.is === 'active' || state.is === 'in-the-background'),
        ).length,
      }
    }

    expect(await counts(first, world.window)).toEqual({ waiting: 1, working: 1 })
    expect(await counts(first, secondWindow)).toEqual({ waiting: 1, working: 1 })
    await first.compactForAPerson(reviewer)
    await first.closeAll()

    const sentBeforeRestart = world.sent.length
    const briefSends = () =>
      world.sent
        .slice(sentBeforeRestart)
        .filter(({ as, words }) => as === 'reviewer' && words.includes(queuedBrief.text))
    let compactionStarted = false
    world.onResumed = (profile, resumed) => {
      if (profile !== 'reviewer' || !(resumed instanceof FakeSessionHandle)) return
      resumed.compactsOnRequest()
      const compact = resumed.compact.bind(resumed)
      resumed.compact = async (instructions) => {
        compactionStarted = true
        await compaction.promise
        return compact(instructions)
      }
      resumed.holdNextTurn()
    }

    const next = world.aHost({ deferStartupUntilFirstList: true, startGapMs: 15 })
    expect(world.store.messagesWaitingIn(reviewer).map(({ messageId }) => messageId)).toEqual([
      queuedBrief.messageId,
    ])
    await executeRuntimeCommand(next, secondWindow, { kind: 'listConversations' })
    await vi.waitFor(() => {
      expect(compactionStarted, 'the queued brief did not start its conversation').toBe(true)
    })
    expect(briefSends()).toEqual([])
    expect(world.store.messagesWaitingIn(reviewer)).toEqual([
      expect.objectContaining({ messageId: queuedBrief.messageId }),
    ])
    compaction.resolve()
    await vi.waitFor(() => {
      expect(briefSends()).toHaveLength(1)
      expect(world.store.messagesWaitingIn(reviewer)).toEqual([])
    })
    await settleFixtureTurns(2, 15)
    expect(briefSends()).toHaveLength(1)
    expect(world.handles.filter(({ as }) => as === 'reviewer')).toHaveLength(2)
    expect(
      world
        .ledger(reviewer)
        .filter(
          (row) => row.type === 'message_unqueued' && row.messageId === queuedBrief.messageId,
        ),
    ).toEqual([expect.objectContaining({ reason: 'sent' })])
    for (const sink of [new RecordingSink('webContents:3'), new RecordingSink('webContents:4')]) {
      const recent = (await executeRuntimeCommand(next, sink, {
        kind: 'listRecentConversations',
      })) as Awaited<ReturnType<RuntimeBridge['listRecentConversations']>>
      expect(
        recent.slice(0, 2).map(({ sessionId, identity }) => [sessionId, identity?.title]),
      ).toEqual([
        [reviewer, reviewerTitle],
        [author, authorTitle],
      ])
      expect(await counts(next, sink)).toEqual({ waiting: 1, working: 1 })
    }
  } finally {
    compaction.resolve()
    await world.cleanUp()
  }
})
