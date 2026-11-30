import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { expect, it } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { RuntimeBridge } from '../src/shared/runtime-ipc'
import { aServiceWorld } from './helpers/a-service-world'
import { callAs } from './helpers/call-tool'
import { RecordingSink, waitFor } from './lib/host-fixture'

it('counts a pending person question and an active turn in both windows', async () => {
  const world = aServiceWorld()
  try {
    world.anAgent('author', 'normal')
    world.anAgent('reviewer', 'normal')
    const first = world.aHost()
    const author = await world.aPersonOpens(first, 'author')
    const reviewer = await world.aPersonOpens(first, 'reviewer')
    const secondWindow = new RecordingSink('webContents:2')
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
  } finally {
    await world.cleanUp()
  }
})
