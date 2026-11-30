import { expect, it } from 'vitest'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { aMoveRequestFixture } from './helpers/move-request-world'

const move = aMoveRequestFixture()

it('a move that restores an archived destination records its expired timed wait', async () => {
  const { world, host, source, target, offer } = move()
  const at = world.clock + 60_000
  const status = await agentToolsFor(host, target)
    .tools.find((one) => one.name === 'update_work')!
    .call({ status: 'Check the sample at the backstop.', on: { time: new Date(at).toISOString() } })
  expect(status.structured).toMatchObject({ outcome: 'ok' })
  const piece = world
    .ledger(target)
    .flatMap((one) => (one.type === 'work_status_set' ? [one.piece] : []))[0]!
  const requestId = await offer()
  expect((await host.archiveConversation(target)).done).toBe(true)
  world.clock = at + 1
  expect(
    await host.decideMoveRequest({ sessionId: source, requestId, decision: 'move' }, world.window),
  ).toMatchObject({ outcome: 'moved' })
  expect(host.whenItWasArchived(target)).toBeNull()
  expect(world.store.rootLines(piece).statusLine?.text).toBe('The wait ended while archived.')
  expect(world.store.rootLines(piece).statusLine?.on).toBeUndefined()
})
