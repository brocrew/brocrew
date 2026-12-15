import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { latch } from './helpers/held-operation'
import type { WorkRecords } from '../src/main/database/work-records'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'

/**
 * A piece is written down — its work row, its number under its parent, a new
 * conversation's title and its `work_given` row — by the time the door that made it answers.
 * Every expectation reads the store the moment the caller answers. The second run makes each
 * command start a turn later, as it will once the writer runs on its own worker, so a caller that
 * does not await one answers before its write.
 */
const request = {
  title: 'Sort the fictional ledger',
  brief: 'Sort the fictional ledger by date.',
  definition_of_done: 'The ledger is sorted and the order is checked.',
}

const later = () => new Promise<void>((resolve) => setImmediate(resolve))

function aTurnLater(records: WorkRecords): WorkRecords {
  return {
    takeOnWork: async (...said) => (await later(), records.takeOnWork(...said)),
  }
}

function theCases(made: (host: RuntimeHost) => RuntimeHost): void {
  let world: AServiceWorld
  let host: RuntimeHost
  beforeEach(() => {
    world = aServiceWorld()
    world.anAgent('caller', 'normal')
    world.anAgent('worker', 'normal')
    world.anAgent('fictional-service', 'service')
    host = made(world.aHost())
  })
  afterEach(() => world.cleanUp())

  const call = (id: string, name: string, args: Record<string, unknown>) =>
    agentToolsFor(host, id)
      .tools.find((tool) => tool.name === name)!
      .call(args)
  const givenIn = (conversation: string, piece: string) =>
    world
      .ledger(conversation)
      .filter((event) => event.type === 'work_given' && event.piece === piece)

  it('work a conversation takes on, under its root, numbered in turn', async () => {
    const { sessionId: caller } = await host.createSession(
      { provider: 'claude', profileId: 'caller', cwd: world.folder, approvalMode: 'auto' },
      world.window,
    )
    const root = world.store.rootOf(caller)!
    const hold = latch()
    world.turnsWait = hold.promise
    try {
      await host.send(caller, 'Please record these requests.', world.window)
      const first = await call(caller, 'take_on_work', { ...request, title: 'First request' })
      const second = await call(caller, 'take_on_work', { ...request, title: 'Second request' })
      expect(first.structured).toMatchObject({ outcome: 'ok', under: root.label })
      expect(second.structured).toMatchObject({ outcome: 'ok', under: root.label })
    } finally {
      hold.open()
    }
    const pieces = world.store.openPiecesOf(caller).filter((one) => one.parent === root.piece)
    expect(pieces.map((one) => [one.label, one.title])).toEqual([
      [`${root.label}.1`, 'First request'],
      [`${root.label}.2`, 'Second request'],
    ])
    for (const piece of pieces) expect(givenIn(caller, piece.piece)).toHaveLength(1)
  })

  it('a give to a new conversation: its piece, its title and its work_given row', async () => {
    const caller = await world.aPersonOpens(host, 'caller')
    const given = await world.gives(host, caller, 'worker')
    if (!given.ok) throw new Error('the fictional give failed')
    const row = world.store.workById(given.piece)
    expect(row).toMatchObject({ owner: given.owner, label: given.label })
    expect(givenIn(given.owner, given.piece)).toHaveLength(1)
    expect(world.ledger(given.owner).some((event) => event.type === 'titled')).toBe(true)
  })

  it('a give to a service: its piece is written in the service’s record', async () => {
    const caller = await world.aPersonOpens(host, 'caller')
    const given = await world.gives(host, caller, 'fictional-service', {
      connectionId: 'claude:sign-in',
      model: 'fake-claude-a',
    })
    if (!given.ok) throw new Error('the fictional give failed')
    expect(world.store.workById(given.piece)).toMatchObject({ owner: given.owner })
    expect(givenIn(given.owner, given.piece)).toHaveLength(1)
  })

  it('two gives from one conversation are numbered in turn', async () => {
    const caller = await world.aPersonOpens(host, 'caller')
    const one = await world.gives(host, caller, 'worker')
    const two = await world.gives(host, caller, 'worker', {
      to: 'new',
      conversation_title: 'Second booking',
    })
    if (!one.ok || !two.ok) throw new Error('a fictional give failed')
    const numbers = [one.piece, two.piece].map((piece) => world.store.workById(piece)!.number)
    expect(numbers[1]).toBe(numbers[0]! + 1)
  })
}

describe('a piece is written down by the time its door answers', () => {
  theCases((host) => host)
})

describe('…when each work write starts a turn later', () => {
  theCases((host) => {
    const at = host as unknown as { workRecords: WorkRecords }
    at.workRecords = aTurnLater(at.workRecords)
    return host
  })
})
