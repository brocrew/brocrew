import { expect, it, vi } from 'vitest'
import { F093World } from './lib/f093-host'
import { RecordingSink } from './lib/host-fixture'
import type { RuntimeEventMessage, SessionLivenessMessage } from '../src/shared/runtime-ipc'

it('delivers each row to its holder before observers, then publishes changed provider information', async () => {
  const world = new F093World()
  const order: string[] = []
  const frames: string[][] = []
  const host = world.buildHost(false, {
    mainThreadWork: {
      start: () => () => {},
      timed<T>(phase: string, work: () => T): T {
        if (phase !== 'runtime provider event delivery') return work()
        const first = order.length
        try {
          return work()
        } finally {
          frames.push(order.slice(first))
        }
      },
    },
  })
  class Window extends RecordingSink {
    override send(message: RuntimeEventMessage): void {
      if (message.event.type === 'user_turn') {
        expect(world.db.inTransaction).toBe(false)
        expect(
          world.store
            .events(message.sessionId)
            .some((entry) => entry.ordinal === message.ordinal && entry.event.type === 'user_turn'),
        ).toBe(true)
      }
      order.push(`${this.ownerId}:row:${message.ordinal}`)
      super.send(message)
    }
    override sendLiveness(message: SessionLivenessMessage): void {
      order.push(`${this.ownerId}:liveness`)
      super.sendLiveness(message)
    }
  }
  const holder = new Window('holder')
  const observer = new Window('observer')
  try {
    const { sessionId } = await host.createSession(
      { provider: 'claude', cwd: world.project, approvalMode: 'auto' },
      holder,
    )
    await host.look(sessionId, observer, false)
    const handle = world.end.newest().handle
    await vi.waitFor(() => expect(holder.types()).toContain('status'))
    order.length = 0
    Object.defineProperty(handle, 'agentInfo', { value: { model: 'reported-model' } })
    handle.simulateActivity('thinking')
    await vi.waitFor(() => expect(order).toContain('holder:liveness'))
    const row = [...holder.messages].reverse().find((message) => message.event.type === 'activity')!
    expect(frames.find((frame) => frame.includes(`holder:row:${row.ordinal}`))).toEqual([
      `holder:row:${row.ordinal}`,
      `observer:row:${row.ordinal}`,
      'holder:liveness',
    ])
    expect(observer.messages.at(-1)).toMatchObject({ ...row, notHeldHere: true })
    order.length = 0
    handle.simulateActivity('thinking')
    const previousOrdinal = row.ordinal
    await vi.waitFor(() =>
      expect(
        holder.messages.some(
          (message) => message.event.type === 'activity' && message.ordinal > previousOrdinal,
        ),
      ).toBe(true),
    )
    const repeated = [...holder.messages]
      .reverse()
      .find((message) => message.event.type === 'activity')!
    expect(frames.find((frame) => frame.includes(`holder:row:${repeated.ordinal}`))).toEqual([
      `holder:row:${repeated.ordinal}`,
      `observer:row:${repeated.ordinal}`,
    ])

    const before = holder.messages.length
    await host.send(sessionId, 'Fictional input', { ownerId: holder.ownerId })
    await vi.waitFor(() =>
      expect(
        holder.messages.slice(before).some((message) => message.event.type === 'user_turn'),
      ).toBe(true),
    )
    const written = holder.messages
      .slice(before)
      .find((message) => message.event.type === 'user_turn')!
    expect(
      world.store
        .events(sessionId)
        .some((entry) => entry.ordinal === written.ordinal && entry.event.type === 'user_turn'),
    ).toBe(true)
    expect(order.indexOf(`holder:row:${written.ordinal}`)).toBeLessThan(
      order.indexOf(`observer:row:${written.ordinal}`),
    )
  } finally {
    await world.dispose()
  }
})

it('publishes settings liveness after the setting is committed and suppresses an unchanged disclosure', async () => {
  const world = new F093World()
  const host = world.buildHost(false)
  const holder = new RecordingSink('holder')
  try {
    const { sessionId } = await host.createSession(
      { provider: 'claude', cwd: world.project, approvalMode: 'auto' },
      holder,
    )
    const observed: string[] = []
    const send = holder.sendLiveness.bind(holder)
    holder.sendLiveness = (message) => {
      observed.push(
        world.store.resumable().find((row) => row.sessionId === sessionId)!.approvalMode!,
      )
      send(message)
    }
    await host.setApprovalMode(sessionId, 'ask', { ownerId: holder.ownerId })
    expect(observed).toEqual(['ask'])
    const before = holder.livenessMessages.length
    await host.setApprovalMode(sessionId, 'ask', { ownerId: holder.ownerId })
    expect(holder.livenessMessages).toHaveLength(before)
  } finally {
    await world.dispose()
  }
})
