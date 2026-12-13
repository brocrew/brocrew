import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { theMessagesOf } from '../src/shared/runtime-ipc'
import { acceptedGive, aServiceWorld, openServiceAndTwoCallers } from './helpers/a-service-world'

const serviceProfile = 'browser-driver'
const speakingAs = (id: string) => ({ ownerId: agentCallerId(id) })

let world: ReturnType<typeof aServiceWorld>

beforeEach(() => {
  world = aServiceWorld({ holderReminders: 'declined' })
})

afterEach(async () => {
  world.turnsWait = null
  await world.cleanUp()
})

const partsOf = (session: string) =>
  world.ledger(session).flatMap((row) => (row.type === 'user_turn' ? theMessagesOf(row) : []))

async function startBusyService() {
  world.store.setDefaultApprovalMode('auto')
  const { host, first, second } = await openServiceAndTwoCallers(world)
  let release = (): void => {}
  world.turnsWait = new Promise<void>((resolve) => {
    release = resolve
  })
  const { owner: service, label } = acceptedGive(await world.gives(host, first, serviceProfile))
  const handle = await vi.waitFor(() => {
    const handle = world.handleOf(serviceProfile)
    expect(handle.status()).toBe('working')
    return handle
  })
  return {
    host,
    service,
    label,
    handle,
    giver: speakingAs(first),
    outsider: { id: second, caller: speakingAs(second) },
    release: () => {
      world.turnsWait = null
      release()
    },
  }
}

it('keeps admitted Stop and Send words behind the held message, with their original caller', async () => {
  const { host, service, handle, giver, outsider, release } = await startBusyService()
  const interrupt = handle.interrupt.bind(handle)
  vi.spyOn(handle, 'interrupt').mockImplementation(async () => {
    await interrupt()
    release()
  })
  try {
    const older = 'Keep the earlier request.'
    const replacement = 'Use the smaller room instead.'
    const queued = await host.queueMessage(service, older, giver)
    expect(queued.outcome).toBe('queued')

    await host.sendInterrupting(service, replacement, outsider.caller)
    await vi.waitFor(() => {
      expect(partsOf(service).slice(1)).toEqual([
        expect.objectContaining({ text: older }),
        expect.objectContaining({ text: replacement, relayedFrom: outsider.id }),
      ])
    })
    expect(world.stopsAsked).toEqual([serviceProfile])
    expect(world.ledger(service).filter((row) => row.type === 'user_turn')).toHaveLength(2)
    expect(world.store.messagesWaitingIn(service)).toEqual([])
  } finally {
    release()
  }
})

it('carries the admitted words once through the retirement and wake', async () => {
  const { host, service, handle, outsider, release } = await startBusyService()
  const stop = vi.spyOn(handle, 'interrupt').mockImplementation(async () => {
    await handle.close()
    release()
  })
  const replacement = 'Meet in the other room.'
  try {
    await host.sendInterrupting(service, replacement, outsider.caller)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(world.handleOf(serviceProfile)).not.toBe(handle)
    expect(world.handleOf(serviceProfile).ref).toEqual(handle.ref)
    expect(partsOf(service).filter((part) => part.text === replacement)).toEqual([
      expect.objectContaining({ relayedFrom: outsider.id }),
    ])
    expect(world.sent.filter((send) => send.words.includes(replacement))).toHaveLength(1)
  } finally {
    release()
  }
})

it('reaches the person approval refusal without stopping or holding the replacement', async () => {
  world.store.setDefaultApprovalMode('ask')
  const { host, first, second } = await openServiceAndTwoCallers(world)
  const { owner: service } = acceptedGive(await world.gives(host, first, serviceProfile))
  await vi.waitFor(() => {
    expect(world.handleOf(serviceProfile).status()).toBe('waiting_permission')
  })
  const before = world.ledger(service)
  await expect(
    host.sendInterrupting(service, 'Move the meeting.', speakingAs(second)),
  ).rejects.toThrow(/waiting for a person/)
  expect(world.stopsAsked).toEqual([])
  expect(world.store.messagesWaitingIn(service)).toEqual([])
  expect(world.ledger(service)).toEqual(before)
  expect(world.handleOf(serviceProfile).status()).toBe('waiting_permission')
})

it('does not treat a piece address as the sender of a Message', async () => {
  const { host, service, label, release } = await startBusyService()
  try {
    expect(host.messageDestination(label)).toBe(service)
    await expect(
      host.sendInterrupting(service, 'Words from a piece label.', speakingAs(label)),
    ).rejects.toThrow(/No window holds this conversation/)
    expect(world.stopsAsked).toEqual([])
    expect(partsOf(service)).toHaveLength(1)
  } finally {
    release()
  }
})

it('stops a running successor when its previous address is named', async () => {
  const firstHost = world.aHost()
  const { sessionId: previous } = await firstHost.createSession(
    { provider: 'claude', profileId: 'previous', cwd: world.folder, approvalMode: 'auto' },
    world.window,
  )
  const sender = await world.aPersonOpens(firstHost, 'sender')
  await firstHost.closeAll()

  const current = world.seedHistoricalSuccessor(previous, 'sess_current')
  const host = world.aHost()
  await host.reopenForAPerson(current, world.window, null)
  let release = (): void => {}
  world.turnsWait = new Promise<void>((resolve) => {
    release = resolve
  })
  const handle = world.handleOf('previous')
  const interrupt = handle.interrupt.bind(handle)
  vi.spyOn(handle, 'interrupt').mockImplementation(async () => {
    await interrupt()
    world.turnsWait = null
    release()
  })
  try {
    await host.send(current, 'The active turn.', world.window)
    expect(handle.status()).toBe('working')
    expect(host.tookItsPlace(previous)).toBe(current)
    await host.sendInterrupting(previous, 'The replacement.', speakingAs(sender))
    expect(world.stopsAsked).toEqual(['previous'])
    expect(partsOf(current)).toEqual([
      expect.objectContaining({ text: 'The active turn.' }),
      expect.objectContaining({ text: 'The replacement.', relayedFrom: sender }),
    ])
  } finally {
    release()
  }
})
