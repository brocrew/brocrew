import { TurnInProgress } from '@brobot2/runtime'
import { describe, expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { aHandoverRowThatFails, aMoveRequestFixture } from './helpers/move-request-world'
import { appendsATurnLater } from './lib/ledger-appends-a-turn-later'

/**
 * Card 327 W7, row 4: a moved request's handover row is in its new conversation's ledger before
 * that conversation is handed the words, below the turn they open. A handover row that fails is a
 * move that never sends: the words wait in the new conversation's queue, and the failed write is
 * logged as every record write's is, and said on its screen as what it means there: the request is
 * still held, and follows a message sent there (card 859).
 */
function theHandoverCases(made: (host: RuntimeHost) => RuntimeHost): void {
  const move = aMoveRequestFixture()

  /** What the new conversation's ledger held each time it was handed words. */
  function watchTheHandover(): () => readonly boolean[] {
    const { world, target } = move()
    const seen: boolean[] = []
    const push = world.sent.push.bind(world.sent)
    world.sent.push = (...sent) => {
      for (const one of sent) {
        if (one.as !== 'target') continue
        seen.push(
          world
            .ledger(target)
            .some((event) => event.type === 'message_unqueued' && event.reason === 'handover'),
        )
      }
      return push(...sent)
    }
    return () => seen
  }

  it('the handover row is down before the new conversation is handed the words', async () => {
    const seen = watchTheHandover()
    const { world, source, target, offer } = move()
    const host = made(move().host)
    const requestId = await offer()
    const ack = await host.decideMoveRequest(
      { sessionId: source, requestId, decision: 'move' },
      world.window,
    )
    expect(ack.outcome).toBe('moved')
    await expect.poll(() => seen().length).toBe(1)
    expect(seen()).toEqual([true])
    const order = world.store
      .events(target)
      .filter(
        ({ event }) =>
          (event.type === 'message_unqueued' && event.reason === 'handover') ||
          event.type === 'user_turn',
      )
      .map(({ event }) => event.type)
    expect(order).toEqual(['message_unqueued', 'user_turn'])
  })

  it('a handover row that fails is a move that never sends, and the failed write is said', async () => {
    const { world, source, target, offer } = move()
    const host = made(move().host)
    const requestId = await offer()
    const failing = aHandoverRowThatFails(world, target)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await host.decideMoveRequest({ sessionId: source, requestId, decision: 'move' }, world.window)
      await expect.poll(() => failing.attempts()).toBeGreaterThan(0)
      expect(world.sent.filter((one) => one.as === 'target')).toHaveLength(0)
      expect(world.store.messagesWaitingIn(target)).toHaveLength(1)
      await expect
        .poll(() => warned.mock.calls.flat().join(' '))
        .toContain(`runtime write failed: session=${target} table=events`)
      expect(world.window.messages).toContainEqual(
        expect.objectContaining({
          sessionId: target,
          event: {
            type: 'error',
            message:
              'The moved request couldn’t be saved. It’s still held here. Send a message and it follows.',
            fatal: false,
          },
        }),
      )
    } finally {
      failing.restore()
      warned.mockRestore()
    }
  })
}

describe('a moved request is handed over only once its handover row is down', () => {
  theHandoverCases((host) => host)
})

describe('…when each append starts a turn later', () => {
  theHandoverCases(appendsATurnLater)
})

describe('a Pause and a moved request', () => {
  const move = aMoveRequestFixture()

  type World = ReturnType<typeof move>['world']
  const handoverRows = (world: World, target: string) =>
    world
      .ledger(target)
      .filter((event) => event.type === 'message_unqueued' && event.reason === 'handover')
  const sentTo = (world: World) => world.sent.filter((one) => one.as === 'target')
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

  /** Moves the request, pressing `press` while its handover row is written. */
  async function aMoveWithAPressDuringItsRow(press: 'pause' | 'endProcesses') {
    const { world, source, target, offer, host } = move()
    const requestId = await offer()
    const append = world.store.append
    let pressed: Promise<boolean> | undefined
    world.store.append = (id, ordinal, event, at) => {
      if (id === target && event.type === 'message_unqueued' && event.reason === 'handover') {
        pressed ??= host.pause(press, world.window)
      }
      append(id, ordinal, event, at)
    }
    await host.decideMoveRequest({ sessionId: source, requestId, decision: 'move' }, world.window)
    await expect.poll(() => pressed).toBeDefined()
    await pressed
    await settle()
    return { world, target }
  }

  it('a Pause before the handover write holds the request with its waiting row open, and Resume hands it over once', async () => {
    const { world, source, target, offer, host } = move()
    const requestId = await offer()
    await host.pause('pause', world.window)
    await host.decideMoveRequest({ sessionId: source, requestId, decision: 'move' }, world.window)
    await settle()
    expect(sentTo(world)).toHaveLength(0)
    expect(handoverRows(world, target)).toHaveLength(0)
    expect(world.store.messagesWaitingIn(target)).toHaveLength(1)

    await host.pause('resume', world.window)
    await expect.poll(() => sentTo(world).length).toBe(1)
    expect(handoverRows(world, target)).toHaveLength(1)
  })

  for (const press of ['pause', 'endProcesses'] as const)
    it(`keeps a move held when ${press} happens during footer preparation`, async () => {
      const { world, source, target, offer, host } = move()
      const requestId = await offer()
      let release!: () => void
      let entered!: () => void
      const waiting = new Promise<void>((resolve) => {
        release = resolve
      })
      const started = new Promise<void>((resolve) => {
        entered = resolve
      })
      const prepare = host['prepareTurnBlock'].bind(host)
      host['prepareTurnBlock'] = async (...args) => {
        if (args[0].id === target) {
          entered()
          await waiting
        }
        return prepare(...args)
      }
      const moving = host.decideMoveRequest(
        { sessionId: source, requestId, decision: 'move' },
        world.window,
      )
      try {
        await started
        const paused = host.pause(press, world.window)
        release()
        await paused
        await moving
        await settle()
        expect(sentTo(world)).toHaveLength(0)
        expect(handoverRows(world, target)).toHaveLength(0)
        expect(world.store.messagesWaitingIn(target)).toHaveLength(1)
      } finally {
        release()
        host['prepareTurnBlock'] = prepare
      }
      await host.pause('resume', world.window)
      await expect.poll(() => sentTo(world).length).toBe(1)
      expect(handoverRows(world, target)).toHaveLength(1)
    })

  it('inserts an earlier Send at its pressed place when managed-plugin waiting is shown late', async () => {
    const { world, target, host } = move()
    const session = host['slots'].get(target)!.session!
    const send = session.handle.send.bind(session.handle)
    const refresh = Object.getOwnPropertyDescriptor(session.handle, 'refreshManagedPlugins')
    Object.defineProperty(session.handle, 'refreshManagedPlugins', {
      value: async () => {},
      configurable: true,
    })
    let release!: () => void
    let entered!: () => void
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    let shown: { id: string; sendInProgress: boolean | undefined } | undefined
    let first = true
    session.handle.send = async (...args) => {
      if (first && args[0].includes('The earlier Send')) {
        first = false
        entered()
        await waiting
        args[3]?.(() => true)
        const row = session.mailbox.find((one) => one.text === 'The earlier Send')
        if (row) shown = { id: row.id, sendInProgress: row.sendInProgress }
        throw new TurnInProgress()
      }
      return send(...args)
    }
    try {
      const earlier = host.send(target, 'The earlier Send', world.window)
      await started
      await host.pause('pause', world.window)
      expect((await host.queueMessage(target, 'The later Queue', world.window)).outcome).toBe(
        'queued',
      )
      release()
      await earlier
      await expect
        .poll(() => session.mailbox.every((one) => one.sendInProgress !== true))
        .toBe(true)
      expect(shown?.sendInProgress).toBe(true)
      expect(session.mailbox.find((one) => one.text === 'The earlier Send')).toMatchObject({
        id: shown!.id,
        sendInProgress: false,
      })
      expect(session.mailbox.map((one) => one.text)).toEqual([
        'The earlier Send',
        'The later Queue',
      ])
      expect(world.store.messagesWaitingIn(target).map((one) => one.text)).toEqual([
        'The earlier Send',
        'The later Queue',
      ])
    } finally {
      release()
      session.handle.send = send
      if (refresh) Object.defineProperty(session.handle, 'refreshManagedPlugins', refresh)
      else delete session.handle.refreshManagedPlugins
    }
  })

  it('wakes surviving queued words after a competing turn ends during footer preparation', async () => {
    const { world, target, host } = move()
    await host.pause('pause', world.window)
    await host.send(target, 'The surviving queued input', world.window)
    let release!: () => void
    let entered!: () => void
    const waiting = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const prepare = host['prepareTurnBlock'].bind(host)
    let held = false
    host['prepareTurnBlock'] = async (...args) => {
      if (args[0].id === target && !held) {
        held = true
        entered()
        await waiting
      }
      return prepare(...args)
    }
    try {
      const resuming = host.pause('resume', world.window)
      await started
      const session = host['slots'].get(target)!.session!
      const ended = session.turnsEnded
      const handle = world.handles.filter((one) => one.as === 'target').at(-1)!.handle
      await handle.send('A competing provider turn')
      await handle.interrupt()
      await expect.poll(() => session.turnsEnded).toBeGreaterThan(ended)
      release()
      await resuming
      await expect
        .poll(
          () => world.sent.filter((one) => one.words.includes('The surviving queued input')).length,
        )
        .toBe(1)
      expect(world.store.messagesWaitingIn(target)).toHaveLength(0)
    } finally {
      release()
      host['prepareTurnBlock'] = prepare
    }
  })

  it('keeps an unnamed batch member in the current-piece selection', () => {
    const { host } = move()
    const handover = host['turnHandover']
    const named = { queued: { drives: 'open-piece' }, handing: { piece: 'open-piece' } }
    expect(handover.currentPieceFor([named])).toBe('open-piece')
    expect(handover.currentPieceFor([named, { queued: {}, handing: null }])).toBeNull()
    expect(handover.currentPieceFor([{ queued: {}, handing: null }])).toBeNull()
  })

  it('a Pause during the handover write follows the one normal attempt, with no second row', async () => {
    const { world, target } = await aMoveWithAPressDuringItsRow('pause')
    expect(sentTo(world)).toHaveLength(1)
    expect(handoverRows(world, target)).toHaveLength(1)
  })

  it('an Emergency stop during the handover write closes it, starts nothing while paused, and does not retry the move', async () => {
    const { world, target } = await aMoveWithAPressDuringItsRow('endProcesses')
    const targets = () => world.handles.filter((one) => one.as === 'target')
    const startedBefore = targets().length
    expect(targets().every(({ handle }) => handle.status() === 'ended')).toBe(true)
    // The one send either went or was kept: never both, and never twice.
    const goneOrKept = () => sentTo(world).length + world.store.messagesWaitingIn(target).length
    expect(goneOrKept()).toBe(1)
    expect(handoverRows(world, target).length).toBeLessThanOrEqual(1)
    const sentBefore = sentTo(world).length
    await settle()
    expect(targets()).toHaveLength(startedBefore)
    expect(sentTo(world)).toHaveLength(sentBefore)
    expect(goneOrKept()).toBe(1)
  })
})
