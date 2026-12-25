import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RuntimeEventMessage, RuntimeStatesMessage } from '../src/shared/runtime-ipc'
import { F093World, waitFor } from './lib/f093-host'

/**
 * Card 1713: every listing forgets what main last said of each conversation, so the next output of
 * a running one finds its state unknown. That was taken for a change, and what waits on the person
 * was counted again for each running agent after each listing.
 */
let world: F093World
let states: RuntimeStatesMessage[]
let sent: RuntimeEventMessage[]

beforeEach(() => {
  world = new F093World()
  states = []
  sent = []
})
afterEach(() => world.dispose())

it('asks for a forgotten state again without counting what waits on the person again', async () => {
  const host = world.buildHost(false, {
    statesMoved: (message) => states.push(message),
    waitingCountMoved: () => {},
  })
  const { sessionId } = await host.createSession(
    { provider: 'claude', cwd: world.project, approvalMode: 'auto' },
    {
      ownerId: 'fictional-window',
      aPersonIsBehindIt: true,
      alive: true,
      send: (message: RuntimeEventMessage) => void sent.push(message),
      sendLiveness() {},
    },
  )
  const agent = world.end.newest().handle
  const said = (from: number) =>
    states.slice(from).some((one) => one.moved.some((moved) => moved.conversation === sessionId))
  await waitFor(() => said(0), 'its first state')
  host.tellTheWaitingCount()
  const counted = vi.spyOn(
    (host as unknown as { listingsAndWindowReads: { readWaitingCount(): unknown } })
      .listingsAndWindowReads,
    'readWaitingCount',
  )

  expect(await host.listConversations()).not.toHaveProperty('refused')
  const before = { states: states.length, sent: sent.length }
  agent.simulateActivity('thinking')
  await waitFor(() => said(before.states), 'the forgotten state said again')
  // The output that found it forgotten was sent without a state: the case this is about.
  expect(sent.slice(before.sent).some((one) => one.agentState === null)).toBe(true)
  expect(counted).not.toHaveBeenCalled()

  // Something that did move still counts at once.
  agent.simulateBackgroundWork({ running: [{ id: 'fern', description: 'Fictional job' }] })
  await waitFor(() => counted.mock.calls.length > 0, 'a count after a real change')
})
