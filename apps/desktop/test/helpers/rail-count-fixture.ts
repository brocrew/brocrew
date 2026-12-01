import { FakeSessionHandle } from '@brobot2/runtime/testing'
import { executeRuntimeCommand } from '../../src/main/runtime/ipc'
import type { RuntimeHost } from '../../src/main/runtime/runtime-host'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { RecordingSink, waitFor } from '../lib/host-fixture'
import type { AServiceWorld } from './a-service-world'
import { callAs } from './call-tool'

export async function openRailCountConversations(world: AServiceWorld) {
  world.anAgent('author', 'normal')
  world.anAgent('reviewer', 'normal')
  const first = world.aHost()
  const author = await world.aPersonOpens(first, 'author')
  const reviewer = await world.aPersonOpens(first, 'reviewer')
  const secondWindow = new RecordingSink('webContents:2')
  return { first, author, reviewer, secondWindow }
}

export async function holdRailCountTurn(
  world: AServiceWorld,
  first: RuntimeHost,
  author: string,
  reviewer: string,
): Promise<void> {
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
}

export async function readRailCounts(host: RuntimeHost, sink: RecordingSink) {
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
